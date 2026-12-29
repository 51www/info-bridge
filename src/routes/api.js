import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { all, get, run, batch, UPLOAD_DIR, now, putBlob, getBlob, deleteBlob, listBlobNames } from '../db.js';
import { createZip } from '../zip.js';
import {
  verifyPassword,
  hashPassword,
  createSessionToken,
  verifySessionToken,
  generateApiKey,
  findApiKey,
} from '../auth.js';

const router = express.Router();

export const SESSION_COOKIE = 'ib_session';
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB || 20);

/* ==================== 工具函数 ==================== */

function ok(res, data = null, status = 200) {
  return res.status(status).json({ ok: true, data });
}

function fail(res, status, message, code = 'BAD_REQUEST') {
  return res.status(status).json({ ok: false, error: { code, message } });
}

/** 取字符串字段：要求 string 类型；未传时返回 fallback */
function str(value, fallback = '') {
  if (value === undefined || value === null) return fallback;
  return String(value);
}

/** 校验长度，超长返回错误信息，否则返回 null */
function checkLen(fields) {
  for (const [label, value, max] of fields) {
    if (value.length > max) return `${label} 长度不能超过 ${max} 个字符（当前 ${value.length}）`;
  }
  return null;
}

/** 解析布尔标记：兼容 JSON 的 true / false 与表单字符串 '1' / 'true' / 'on' */
function boolFlag(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  const s = String(value).trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'on' || s === 'yes';
}

function parseId(raw) {
  if (!/^\d+$/.test(String(raw))) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function pagination(req, defaultSize = 20, maxSize = 500) {
  let page = parseInt(req.query.page, 10) || 1;
  let pageSize = parseInt(req.query.pageSize, 10) || defaultSize;
  page = Math.max(1, page);
  pageSize = Math.min(maxSize, Math.max(1, pageSize));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

/* ==================== 认证中间件 ==================== */

/**
 * 接受两种凭证：
 *  - 管理后台会话 Cookie（页面使用）
 *  - API Key：请求头 X-API-Key 或 Authorization: Bearer <key>（Agent 调用接口使用）
 */
export async function requireAnyAuth(req, res, next) {
  try {
    const headerKey = req.get('X-API-Key');
    const bearer = (req.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const plainKey = headerKey || bearer;

    if (plainKey) {
      const key = await findApiKey(plainKey.trim());
      if (!key) return fail(res, 401, 'API Key 无效或已停用', 'INVALID_API_KEY');
      await run('UPDATE api_keys SET last_used_at = ? WHERE id = ?', [now(), key.id]);
      req.auth = { type: 'apikey', keyId: key.id, name: key.name };
      return next();
    }

    const token = req.cookies?.[SESSION_COOKIE];
    const session = verifySessionToken(token);
    if (session) {
      const user = await get('SELECT id, username FROM users WHERE id = ?', [session.uid]);
      if (user) {
        req.auth = { type: 'session', user };
        return next();
      }
    }
    return fail(res, 401, '未登录或 API Key 缺失', 'UNAUTHORIZED');
  } catch (e) {
    next(e);
  }
}

/** 仅管理后台会话可用（账号管理、API Key 管理、数据备份） */
export async function requireSession(req, res, next) {
  try {
    const token = req.cookies?.[SESSION_COOKIE];
    const session = verifySessionToken(token);
    if (session) {
      const user = await get('SELECT id, username FROM users WHERE id = ?', [session.uid]);
      if (user) {
        req.auth = { type: 'session', user };
        return next();
      }
    }
    return fail(res, 401, '请先登录管理后台', 'UNAUTHORIZED');
  } catch (e) {
    next(e);
  }
}

/* ==================== 上传配置 ==================== */

/* 上传文件先放内存，校验通过后写进数据库（file_blobs），实例重建/重新部署都不会丢 */
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024 } });

/** 生成随机存储名，保留原扩展名 */
function newStoredName(originalname) {
  const ext = path.extname(originalname || '').toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 16);
  return `${crypto.randomBytes(16).toString('hex')}${ext}`;
}

/** 写入文件内容（同时清掉本地同名残留，避免旧实例文件被误用） */
async function saveStoredFile(storedName, buf) {
  await putBlob(storedName, buf);
  fs.rm(path.join(UPLOAD_DIR, path.basename(storedName)), { force: true }, () => {});
}

async function removeStoredFile(storedName) {
  if (!storedName) return;
  await deleteBlob(storedName);
  const p = path.join(UPLOAD_DIR, path.basename(storedName));
  fs.rm(p, { force: true }, () => {});
}

/* ==================== 账号管理（仅会话） ==================== */

router.get('/account', requireSession, async (req, res) => {
  const user = await get('SELECT username, created_at, updated_at FROM users WHERE id = 1');
  ok(res, user);
});

router.put('/account', requireSession, async (req, res) => {
  const user = await get('SELECT * FROM users WHERE id = 1');
  const currentPassword = str(req.body?.currentPassword);
  const newUsername = str(req.body?.username, user.username).trim();
  const newPassword = str(req.body?.newPassword);

  if (!currentPassword) return fail(res, 400, '请输入当前密码');
  if (!verifyPassword(currentPassword, user.password_hash)) return fail(res, 400, '当前密码不正确', 'WRONG_PASSWORD');
  if (!newUsername) return fail(res, 400, '用户名不能为空');
  const lenErr = checkLen([['用户名', newUsername, 100]]);
  if (lenErr) return fail(res, 400, lenErr);
  if (newPassword && newPassword.length < 6) return fail(res, 400, '新密码至少 6 位');
  if (!newPassword && newUsername === user.username) return fail(res, 400, '没有任何改动');

  const passwordHash = newPassword ? hashPassword(newPassword) : user.password_hash;
  await run('UPDATE users SET username = ?, password_hash = ?, updated_at = ? WHERE id = 1', [newUsername, passwordHash, now()]);

  // 密码变更后重新签发会话，旧令牌作废（配合前端刷新）
  if (newPassword) {
    res.cookie(SESSION_COOKIE, createSessionToken(1), {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 7 * 24 * 3600 * 1000,
      path: '/',
    });
  }
  const updated = await get('SELECT username, created_at, updated_at FROM users WHERE id = 1');
  ok(res, updated);
});

/* ==================== API Key 管理（仅会话） ==================== */

router.get('/apikeys', requireSession, async (_req, res) => {
  const rows = await all('SELECT id, name, key_prefix, enabled, last_used_at, created_at FROM api_keys ORDER BY id DESC');
  ok(res, rows.map((r) => ({ ...r, enabled: !!r.enabled })));
});

router.post('/apikeys', requireSession, async (req, res) => {
  const name = str(req.body?.name).trim();
  if (!name) return fail(res, 400, '请填写 Key 名称（建议写明用途或所属 Agent）');
  const lenErr = checkLen([['名称', name, 100]]);
  if (lenErr) return fail(res, 400, lenErr);

  const { plain, prefix, hash } = generateApiKey();
  const createdAt = now();
  const info = await run('INSERT INTO api_keys (name, key_prefix, key_hash, enabled, created_at) VALUES (?, ?, ?, 1, ?)', [
    name,
    prefix,
    hash,
    createdAt,
  ]);
  // 完整 Key 只在创建时返回一次
  ok(res, { id: info.lastInsertRowid, name, key_prefix: prefix, enabled: true, last_used_at: null, created_at: createdAt, key: plain }, 201);
});

router.patch('/apikeys/:id', requireSession, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return fail(res, 400, 'ID 不合法');
  const row = await get('SELECT * FROM api_keys WHERE id = ?', [id]);
  if (!row) return fail(res, 404, 'API Key 不存在', 'NOT_FOUND');

  const name = req.body?.name !== undefined ? str(req.body.name).trim() : row.name;
  const enabled = req.body?.enabled !== undefined ? (req.body.enabled ? 1 : 0) : row.enabled;
  if (!name) return fail(res, 400, '名称不能为空');
  const lenErr = checkLen([['名称', name, 100]]);
  if (lenErr) return fail(res, 400, lenErr);

  await run('UPDATE api_keys SET name = ?, enabled = ? WHERE id = ?', [name, enabled, id]);
  const updated = await get('SELECT id, name, key_prefix, enabled, last_used_at, created_at FROM api_keys WHERE id = ?', [id]);
  ok(res, { ...updated, enabled: !!updated.enabled });
});

router.delete('/apikeys/:id', requireSession, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return fail(res, 400, 'ID 不合法');
  const info = await run('DELETE FROM api_keys WHERE id = ?', [id]);
  if (!info.changes) return fail(res, 404, 'API Key 不存在', 'NOT_FOUND');
  ok(res, { id });
});

/* ==================== 概览统计（会话 或 API Key） ==================== */

router.get('/stats', requireAnyAuth, async (_req, res) => {
  const msgTotal = (await get('SELECT COUNT(*) AS c FROM messages')).c;
  const byStatus = await all('SELECT status, COUNT(*) AS c FROM messages GROUP BY status ORDER BY c DESC');
  const f = await get(`
    SELECT COUNT(*) AS total,
           COALESCE(SUM(size), 0) AS totalSize,
           COALESCE(SUM(CASE WHEN stored_name IS NOT NULL THEN 1 ELSE 0 END), 0) AS uploaded
    FROM files
  `);
  ok(res, {
    messages: { total: Number(msgTotal), byStatus: byStatus.map((r) => ({ ...r, c: Number(r.c) })) },
    files: {
      total: Number(f.total),
      uploaded: Number(f.uploaded),
      linked: Number(f.total) - Number(f.uploaded),
      totalSize: Number(f.totalSize),
    },
  });
});

/* ==================== 消息管理（会话 或 API Key） ==================== */

function normalizeMessage(body, existing = null) {
  const pick = (key, fallback) => (body[key] !== undefined ? str(body[key]) : fallback);
  const data = {
    source: pick('source', existing ? existing.source : '').trim(),
    title: pick('title', existing ? existing.title : '').trim(),
    content: body.content !== undefined ? String(body.content) : existing ? existing.content : '',
    status: pick('status', existing ? existing.status : '待处理').trim() || '待处理',
    note: pick('note', existing ? existing.note : '').trim(),
  };
  return data;
}

function validateMessage(data) {
  if (!data.title) return '标题（title）不能为空';
  return (
    checkLen([
      ['来源（source）', data.source, 100],
      ['标题（title）', data.title, 100],
      ['状态（status）', data.status, 100],
      ['备注（note）', data.note, 100],
      ['消息内容（content）', data.content, 1024 * 1024],
    ]) || null
  );
}

router.get('/messages', requireAnyAuth, async (req, res) => {
  const { page, pageSize, offset } = pagination(req);
  const where = [];
  const params = [];
  if (req.query.source) {
    where.push('source = ?');
    params.push(String(req.query.source));
  }
  if (req.query.status) {
    where.push('status = ?');
    params.push(String(req.query.status));
  }
  if (req.query.q) {
    const like = `%${String(req.query.q).replace(/[%_]/g, (m) => '\\' + m)}%`;
    where.push("(title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\' OR source LIKE ? ESCAPE '\\' OR note LIKE ? ESCAPE '\\')");
    params.push(like, like, like, like);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalRow = await get(`SELECT COUNT(*) AS c FROM messages ${whereSql}`, params);
  const items = await all(`SELECT * FROM messages ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`, [...params, pageSize, offset]);
  ok(res, { items, total: Number(totalRow.c), page, pageSize });
});

router.get('/messages/:id', requireAnyAuth, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return fail(res, 400, 'ID 不合法');
  const row = await get('SELECT * FROM messages WHERE id = ?', [id]);
  if (!row) return fail(res, 404, '消息不存在', 'NOT_FOUND');
  ok(res, row);
});

router.post('/messages', requireAnyAuth, async (req, res) => {
  const data = normalizeMessage(req.body || {});
  const err = validateMessage(data);
  if (err) return fail(res, 400, err);
  const t = now();
  const info = await run(
    'INSERT INTO messages (source, title, content, status, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [data.source, data.title, data.content, data.status, data.note, t, t]
  );
  const row = await get('SELECT * FROM messages WHERE id = ?', [info.lastInsertRowid]);
  ok(res, row, 201);
});

async function updateMessage(req, res) {
  const id = parseId(req.params.id);
  if (!id) return fail(res, 400, 'ID 不合法');
  const existing = await get('SELECT * FROM messages WHERE id = ?', [id]);
  if (!existing) return fail(res, 404, '消息不存在', 'NOT_FOUND');
  const body = req.body || {};
  if (!['source', 'title', 'content', 'status', 'note'].some((k) => body[k] !== undefined)) {
    return fail(res, 400, '没有可更新的字段（可更新 source/title/content/status/note）');
  }
  const data = normalizeMessage(body, existing);
  const err = validateMessage(data);
  if (err) return fail(res, 400, err);
  await run('UPDATE messages SET source = ?, title = ?, content = ?, status = ?, note = ?, updated_at = ? WHERE id = ?', [
    data.source,
    data.title,
    data.content,
    data.status,
    data.note,
    now(),
    id,
  ]);
  ok(res, await get('SELECT * FROM messages WHERE id = ?', [id]));
}

router.put('/messages/:id', requireAnyAuth, updateMessage);
router.patch('/messages/:id', requireAnyAuth, updateMessage);

router.delete('/messages/:id', requireAnyAuth, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return fail(res, 400, 'ID 不合法');
  const info = await run('DELETE FROM messages WHERE id = ?', [id]);
  if (!info.changes) return fail(res, 404, '消息不存在', 'NOT_FOUND');
  ok(res, { id });
});

/* ==================== 文件管理（会话 或 API Key） ==================== */

function fileUrlFor(storedName) {
  return `/d/${storedName}`;
}

/** 生成固定链接凭证（32 位随机十六进制，不可枚举；与随机存储名同级强度） */
function newFixedToken() {
  return crypto.randomBytes(16).toString('hex');
}

/** 对外返回的文件记录：fixed 转布尔，并附带固定链接 permalink（未设置固定时为 null） */
function fileView(row) {
  if (!row) return row;
  const fixed = !!row.fixed;
  return {
    ...row,
    fixed,
    permalink: fixed && row.fixed_token ? `/p/${row.fixed_token}` : null,
  };
}

router.get('/files', requireAnyAuth, async (req, res) => {
  const { page, pageSize, offset } = pagination(req);
  const where = [];
  const params = [];
  if (req.query.source) {
    where.push('source = ?');
    params.push(String(req.query.source));
  }
  if (req.query.app_type) {
    where.push('app_type = ?');
    params.push(String(req.query.app_type));
  }
  if (req.query.q) {
    const like = `%${String(req.query.q).replace(/[%_]/g, (m) => '\\' + m)}%`;
    where.push("(title LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\' OR source LIKE ? ESCAPE '\\' OR app_type LIKE ? ESCAPE '\\')");
    params.push(like, like, like, like);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalRow = await get(`SELECT COUNT(*) AS c FROM files ${whereSql}`, params);
  const items = await all(`SELECT * FROM files ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`, [...params, pageSize, offset]);
  ok(res, { items: items.map(fileView), total: Number(totalRow.c), page, pageSize });
});

/* 批量导出：把选中的文件打包成一个 zip 下载（外部链接不打包，写进「导出清单.txt」）
   注意：必须定义在 /files/:id 之前，否则 export 会被当成 id */
const EXPORT_MAX_FILES = 500;

function safeZipName(title) {
  return String(title || '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 60) || 'file';
}

router.get('/files/export', requireAnyAuth, async (req, res) => {
  const rawIds = String(req.query.ids || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!rawIds.length) return fail(res, 400, '请指定要导出的文件（ids，逗号分隔）');
  if (rawIds.length > EXPORT_MAX_FILES) return fail(res, 400, `一次最多导出 ${EXPORT_MAX_FILES} 个文件`);
  const ids = [];
  for (const raw of rawIds) {
    const id = parseId(raw);
    if (!id) return fail(res, 400, `ID 不合法：${raw}`);
    if (!ids.includes(id)) ids.push(id);
  }

  const placeholders = ids.map(() => '?').join(',');
  const rows = await all(`SELECT * FROM files WHERE id IN (${placeholders}) ORDER BY id ASC`, ids);
  if (!rows.length) return fail(res, 404, '所选文件不存在', 'NOT_FOUND');

  const entries = [];
  const usedNames = new Set();
  const manifest = ['# Info Bridge 文件导出清单', `导出时间：${now()}`, `文件数量：${rows.length}`, ''];
  let packed = 0;
  let missing = 0;
  let external = 0;

  for (const r of rows) {
    const isLocal = typeof r.stored_name === 'string' && r.stored_name && String(r.url || '').startsWith('/d/');
    let note;
    if (isLocal) {
      const stored = path.basename(r.stored_name);
      const content = await getBlob(stored);
      if (content) {
        const ext = path.extname(stored).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 16);
        const base = safeZipName(r.title);
        let zipName = `${r.id}-${base}${ext}`;
        let n = 2;
        while (usedNames.has(zipName)) zipName = `${r.id}-${base}(${n++})${ext}`;
        usedNames.add(zipName);
        entries.push({ name: zipName, data: content, mtime: new Date() });
        packed++;
        note = `已打包：${zipName}`;
      } else {
        missing++;
        note = '文件本体不存在（可能已被删除），未打包';
      }
    } else {
      external++;
      note = '外部链接，未打包，请使用下面的链接下载';
    }
    manifest.push(`#${r.id}  ${r.title}`);
    manifest.push(`  来源：${r.source || '—'} | 应用类型：${r.app_type || '—'} | 大小：${formatBytes(r.size)} | 创建：${r.created_at}`);
    manifest.push(`  链接：${r.url}`);
    if (r.fixed && r.fixed_token) manifest.push(`  固定链接：/p/${r.fixed_token}（替换文件后不变）`);
    manifest.push(`  状态：${note}`);
    manifest.push('');
  }
  manifest.push(`打包文件 ${packed} 个，外部链接 ${external} 个，缺失文件 ${missing} 个。`);
  entries.push({ name: '导出清单.txt', data: Buffer.from(manifest.join('\n'), 'utf8'), mtime: new Date() });

  const zip = createZip(entries);
  const stamp = now().replace(/[^0-9]/g, '').slice(0, 12);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="info-bridge-files-${stamp}.zip"`);
  res.setHeader('Content-Length', String(zip.length));
  res.end(zip);
});

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(2)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

router.get('/files/:id', requireAnyAuth, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return fail(res, 400, 'ID 不合法');
  const row = await get('SELECT * FROM files WHERE id = ?', [id]);
  if (!row) return fail(res, 404, '文件不存在', 'NOT_FOUND');
  ok(res, fileView(row));
});

/** 兼容：无文件时 multer 直接跳过；有文件时内容先放内存 */
const maybeUpload = (req, res, next) => {
  if (req.is('multipart/form-data')) return upload.single('file')(req, res, next);
  return next();
};

router.post('/files', requireAnyAuth, maybeUpload, async (req, res) => {
  // multer 出错时，错误会走统一错误处理
  const body = req.body || {};
  let title = str(body.title).trim();
  let source = str(body.source).trim();
  let appType = str(body.app_type).trim();
  let url = str(body.url).trim();
  let size = body.size !== undefined ? Number(body.size) : 0;
  let storedName = null;

  if (req.file) {
    storedName = newStoredName(req.file.originalname);
    size = req.file.size;
    url = fileUrlFor(storedName);
    if (!title) title = Buffer.from(req.file.originalname, 'latin1').toString('utf8'); // multer 中文文件名编码修正
  }

  if (!title) return fail(res, 400, '标题（title）不能为空');
  if (!url) return fail(res, 400, '请上传文件，或填写外部链接（url）');
  if (!Number.isFinite(size) || size < 0) size = 0;
  const lenErr = checkLen([
    ['标题（title）', title, 100],
    ['来源（source）', source, 100],
    ['应用类型（app_type）', appType, 100],
    ['链接（url）', url, 1000],
  ]);
  if (lenErr) return fail(res, 400, lenErr);

  if (req.file) await saveStoredFile(storedName, req.file.buffer);

  const fixed = boolFlag(body.fixed, false);
  const fixedToken = fixed ? newFixedToken() : null;

  const t = now();
  const info = await run(
    'INSERT INTO files (title, source, app_type, size, url, stored_name, fixed, fixed_token, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [title, source, appType, Math.round(size), url, storedName, fixed ? 1 : 0, fixedToken, t, t]
  );
  const row = await get('SELECT * FROM files WHERE id = ?', [info.lastInsertRowid]);
  ok(res, fileView(row), 201);
});

async function updateFile(req, res) {
  const id = parseId(req.params.id);
  if (!id) return fail(res, 400, 'ID 不合法');
  const existing = await get('SELECT * FROM files WHERE id = ?', [id]);
  if (!existing) return fail(res, 404, '文件不存在', 'NOT_FOUND');
  const body = req.body || {};

  let title = body.title !== undefined ? str(body.title).trim() : existing.title;
  let source = body.source !== undefined ? str(body.source).trim() : existing.source;
  let appType = body.app_type !== undefined ? str(body.app_type).trim() : existing.app_type;
  let url = body.url !== undefined ? str(body.url).trim() : existing.url;
  let size = body.size !== undefined && body.size !== '' ? Number(body.size) : existing.size;
  let storedName = existing.stored_name;
  let oldStored = null;

  // 固定链接：开启时生成 token，关闭时作废旧 token；未传 fixed 时保持现状
  let fixed = existing.fixed ? 1 : 0;
  let fixedToken = existing.fixed_token || null;
  if (body.fixed !== undefined) {
    if (boolFlag(body.fixed, !!existing.fixed)) {
      if (!fixed || !fixedToken) fixedToken = newFixedToken();
      fixed = 1;
    } else {
      fixed = 0;
      fixedToken = null;
    }
  }

  if (req.file) {
    oldStored = existing.stored_name;
    storedName = newStoredName(req.file.originalname);
    size = req.file.size;
    url = fileUrlFor(storedName);
    // 标题未传时保留原标题，不覆盖
  } else if (existing.stored_name && url !== existing.url) {
    // url 改成外链（如云盘公链）：记录转为外部文件，成功后删除服务器上的本地文件本体
    oldStored = existing.stored_name;
    storedName = null;
  }

  if (!title) return fail(res, 400, '标题（title）不能为空');
  if (!url) return fail(res, 400, '链接（url）不能为空');
  if (!Number.isFinite(size) || size < 0) size = 0;
  const lenErr = checkLen([
    ['标题（title）', title, 100],
    ['来源（source）', source, 100],
    ['应用类型（app_type）', appType, 100],
    ['链接（url）', url, 1000],
  ]);
  if (lenErr) return fail(res, 400, lenErr);

  if (req.file) await saveStoredFile(storedName, req.file.buffer);

  await run('UPDATE files SET title = ?, source = ?, app_type = ?, size = ?, url = ?, stored_name = ?, fixed = ?, fixed_token = ?, updated_at = ? WHERE id = ?', [
    title,
    source,
    appType,
    Math.round(size),
    url,
    storedName,
    fixed,
    fixedToken,
    now(),
    id,
  ]);
  if (oldStored && oldStored !== storedName) await removeStoredFile(oldStored);
  ok(res, fileView(await get('SELECT * FROM files WHERE id = ?', [id])));
}

router.put('/files/:id', requireAnyAuth, maybeUpload, updateFile);
router.patch('/files/:id', requireAnyAuth, maybeUpload, updateFile);

router.delete('/files/:id', requireAnyAuth, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return fail(res, 400, 'ID 不合法');
  const row = await get('SELECT * FROM files WHERE id = ?', [id]);
  if (!row) return fail(res, 404, '文件不存在', 'NOT_FOUND');
  await run('DELETE FROM files WHERE id = ?', [id]);
  if (row.stored_name) await removeStoredFile(row.stored_name);
  ok(res, { id });
});

/* ==================== 数据备份与恢复（仅会话） ==================== */

const BACKUP_APP = 'info-bridge';
const BACKUP_FORMAT = 1;
const UPLOAD_FILE_RE = /^[a-f0-9]{32}(\.[a-z0-9]{1,16})?$/;

const restoreUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: Math.max(MAX_UPLOAD_MB, 100) * 1024 * 1024 },
});

/** 导出全量备份：全部业务表 + uploads 下已上传文件（base64），单 JSON 文件 */
router.get('/backup', requireSession, async (_req, res, next) => {
  try {
    const dump = {
      app: BACKUP_APP,
      format: BACKUP_FORMAT,
      exportedAt: now(),
      tables: {
        users: await all('SELECT * FROM users'),
        api_keys: await all('SELECT * FROM api_keys'),
        messages: await all('SELECT * FROM messages'),
        files: await all('SELECT * FROM files'),
      },
      uploads: {},
    };
    for (const name of await listBlobNames()) {
      if (!UPLOAD_FILE_RE.test(name)) continue;
      const buf = await getBlob(name);
      if (buf) dump.uploads[name] = buf.toString('base64');
    }
    const stamp = now().replace(/[^0-9]/g, '').slice(0, 12);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="info-bridge-backup-${stamp}.json"`);
    res.send(JSON.stringify(dump));
  } catch (e) {
    next(e);
  }
});

/** 从备份文件恢复：整表替换（保留原 ID）+ 替换 uploads 目录内容；meta（会话密钥）不动 */
router.post('/restore', requireSession, (req, res, next) => {
  restoreUpload.single('file')(req, res, async (err) => {
    if (err) return next(err);
    try {
      if (!req.file || !req.file.buffer?.length) return fail(res, 400, '请选择备份文件（.json）');
      let data;
      try {
        data = JSON.parse(req.file.buffer.toString('utf8'));
      } catch {
        return fail(res, 400, '备份文件不是合法的 JSON');
      }
      if (!data || data.app !== BACKUP_APP || data.format !== BACKUP_FORMAT || !data.tables || typeof data.tables !== 'object') {
        return fail(res, 400, '不是有效的 Info Bridge 备份文件');
      }
      const pick = (k) => (Array.isArray(data.tables[k]) ? data.tables[k] : []);
      const users = pick('users');
      const apiKeys = pick('api_keys');
      const messages = pick('messages');
      const files = pick('files');
      if (!users.length || !users[0]?.username || !users[0]?.password_hash) {
        return fail(res, 400, '备份里缺少管理员账号，已中止恢复');
      }
      const rawUploads = data.uploads && typeof data.uploads === 'object' ? data.uploads : {};
      const uploads = [];
      for (const [k, v] of Object.entries(rawUploads)) {
        const name = String(k);
        if (name !== path.basename(name) || !UPLOAD_FILE_RE.test(name) || typeof v !== 'string') {
          return fail(res, 400, '备份中的文件名不合法，已中止恢复');
        }
        uploads.push([name, Buffer.from(v, 'base64')]);
      }

      // 1) 数据库整表替换（单事务 batch，任一条失败全部回滚）
      const stmts = [
        { sql: 'DELETE FROM messages' },
        { sql: 'DELETE FROM files' },
        { sql: 'DELETE FROM api_keys' },
        { sql: 'DELETE FROM users' },
      ];
      for (const r of users) {
        stmts.push({
          sql: 'INSERT INTO users (id, username, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
          args: [r.id ?? 1, r.username, r.password_hash, r.created_at, r.updated_at],
        });
      }
      for (const r of apiKeys) {
        stmts.push({
          sql: 'INSERT INTO api_keys (id, name, key_prefix, key_hash, enabled, last_used_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          args: [r.id, r.name, r.key_prefix, r.key_hash, r.enabled ? 1 : 0, r.last_used_at ?? null, r.created_at],
        });
      }
      for (const r of messages) {
        stmts.push({
          sql: 'INSERT INTO messages (id, source, title, content, status, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          args: [r.id, r.source ?? '', r.title, r.content ?? '', r.status ?? '待处理', r.note ?? '', r.created_at, r.updated_at],
        });
      }
      for (const r of files) {
        const fixedToken = typeof r.fixed_token === 'string' && /^[a-f0-9]{32}$/.test(r.fixed_token) ? r.fixed_token : null;
        stmts.push({
          sql: 'INSERT INTO files (id, title, source, app_type, size, url, stored_name, fixed, fixed_token, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          args: [r.id, r.title, r.source ?? '', r.app_type ?? '', r.size ?? 0, r.url, r.stored_name ?? null, r.fixed && fixedToken ? 1 : 0, fixedToken, r.created_at, r.updated_at],
        });
      }
      await batch(stmts);

      // 2) 上传文件：写入备份中的文件，删除备份里没有的旧文件
      const keep = new Set(uploads.map(([n]) => n));
      for (const [name, buf] of uploads) await putBlob(name, buf);
      for (const existing of await listBlobNames()) {
        if (!keep.has(existing)) await deleteBlob(existing);
      }

      ok(res, {
        restoredAt: now(),
        exportedAt: data.exportedAt || null,
        messages: messages.length,
        files: files.length,
        api_keys: apiKeys.length,
        uploads: uploads.length,
      });
    } catch (e) {
      next(e);
    }
  });
});

export default router;