import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import db, { UPLOAD_DIR, now } from '../db.js';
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
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB || 200);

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
export function requireAnyAuth(req, res, next) {
  const headerKey = req.get('X-API-Key');
  const bearer = (req.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const plainKey = headerKey || bearer;

  if (plainKey) {
    const key = findApiKey(plainKey.trim());
    if (!key) return fail(res, 401, 'API Key 无效或已停用', 'INVALID_API_KEY');
    db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(now(), key.id);
    req.auth = { type: 'apikey', keyId: key.id, name: key.name };
    return next();
  }

  const token = req.cookies?.[SESSION_COOKIE];
  const session = verifySessionToken(token);
  if (session) {
    const user = db.prepare('SELECT id, username FROM users WHERE id = ?').get(session.uid);
    if (user) {
      req.auth = { type: 'session', user };
      return next();
    }
  }
  return fail(res, 401, '未登录或 API Key 缺失', 'UNAUTHORIZED');
}

/** 仅管理后台会话可用（账号管理、API Key 管理） */
export function requireSession(req, res, next) {
  const token = req.cookies?.[SESSION_COOKIE];
  const session = verifySessionToken(token);
  if (session) {
    const user = db.prepare('SELECT id, username FROM users WHERE id = ?').get(session.uid);
    if (user) {
      req.auth = { type: 'session', user };
      return next();
    }
  }
  return fail(res, 401, '请先登录管理后台', 'UNAUTHORIZED');
}

/* ==================== 上传配置 ==================== */

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 16);
    cb(null, `${crypto.randomBytes(16).toString('hex')}${ext}`);
  },
});
const upload = multer({ storage, limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024 } });

function removeStoredFile(storedName) {
  if (!storedName) return;
  const p = path.join(UPLOAD_DIR, path.basename(storedName));
  fs.rm(p, { force: true }, () => {});
}

/* ==================== 账号管理（仅会话） ==================== */

router.get('/account', requireSession, (req, res) => {
  const user = db.prepare('SELECT username, created_at, updated_at FROM users WHERE id = 1').get();
  ok(res, user);
});

router.put('/account', requireSession, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = 1').get();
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
  db.prepare('UPDATE users SET username = ?, password_hash = ?, updated_at = ? WHERE id = 1')
    .run(newUsername, passwordHash, now());

  // 密码变更后重新签发会话，旧令牌作废（配合前端刷新）
  if (newPassword) {
    res.cookie(SESSION_COOKIE, createSessionToken(1), {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 7 * 24 * 3600 * 1000,
      path: '/',
    });
  }
  const updated = db.prepare('SELECT username, created_at, updated_at FROM users WHERE id = 1').get();
  ok(res, updated);
});

/* ==================== API Key 管理（仅会话） ==================== */

router.get('/apikeys', requireSession, (_req, res) => {
  const rows = db.prepare('SELECT id, name, key_prefix, enabled, last_used_at, created_at FROM api_keys ORDER BY id DESC').all();
  ok(res, rows.map((r) => ({ ...r, enabled: !!r.enabled })));
});

router.post('/apikeys', requireSession, (req, res) => {
  const name = str(req.body?.name).trim();
  if (!name) return fail(res, 400, '请填写 Key 名称（建议写明用途或所属 Agent）');
  const lenErr = checkLen([['名称', name, 100]]);
  if (lenErr) return fail(res, 400, lenErr);

  const { plain, prefix, hash } = generateApiKey();
  const createdAt = now();
  const info = db.prepare('INSERT INTO api_keys (name, key_prefix, key_hash, enabled, created_at) VALUES (?, ?, ?, 1, ?)')
    .run(name, prefix, hash, createdAt);
  // 完整 Key 只在创建时返回一次
  ok(res, { id: info.lastInsertRowid, name, key_prefix: prefix, enabled: true, last_used_at: null, created_at: createdAt, key: plain }, 201);
});

router.patch('/apikeys/:id', requireSession, (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return fail(res, 400, 'ID 不合法');
  const row = db.prepare('SELECT * FROM api_keys WHERE id = ?').get(id);
  if (!row) return fail(res, 404, 'API Key 不存在', 'NOT_FOUND');

  const name = req.body?.name !== undefined ? str(req.body.name).trim() : row.name;
  const enabled = req.body?.enabled !== undefined ? (req.body.enabled ? 1 : 0) : row.enabled;
  if (!name) return fail(res, 400, '名称不能为空');
  const lenErr = checkLen([['名称', name, 100]]);
  if (lenErr) return fail(res, 400, lenErr);

  db.prepare('UPDATE api_keys SET name = ?, enabled = ? WHERE id = ?').run(name, enabled, id);
  const updated = db.prepare('SELECT id, name, key_prefix, enabled, last_used_at, created_at FROM api_keys WHERE id = ?').get(id);
  ok(res, { ...updated, enabled: !!updated.enabled });
});

router.delete('/apikeys/:id', requireSession, (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return fail(res, 400, 'ID 不合法');
  const info = db.prepare('DELETE FROM api_keys WHERE id = ?').run(id);
  if (!info.changes) return fail(res, 404, 'API Key 不存在', 'NOT_FOUND');
  ok(res, { id });
});

/* ==================== 概览统计（会话 或 API Key） ==================== */

router.get('/stats', requireAnyAuth, (_req, res) => {
  const msgTotal = db.prepare('SELECT COUNT(*) AS c FROM messages').get().c;
  const byStatus = db.prepare('SELECT status, COUNT(*) AS c FROM messages GROUP BY status ORDER BY c DESC').all();
  const f = db.prepare(`
    SELECT COUNT(*) AS total,
           COALESCE(SUM(size), 0) AS totalSize,
           COALESCE(SUM(CASE WHEN stored_name IS NOT NULL THEN 1 ELSE 0 END), 0) AS uploaded
    FROM files
  `).get();
  ok(res, {
    messages: { total: msgTotal, byStatus },
    files: { total: f.total, uploaded: f.uploaded, linked: f.total - f.uploaded, totalSize: f.totalSize },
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

router.get('/messages', requireAnyAuth, (req, res) => {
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
  const total = db.prepare(`SELECT COUNT(*) AS c FROM messages ${whereSql}`).get(...params).c;
  const items = db.prepare(`SELECT * FROM messages ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...params, pageSize, offset);
  ok(res, { items, total, page, pageSize });
});

router.get('/messages/:id', requireAnyAuth, (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return fail(res, 400, 'ID 不合法');
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  if (!row) return fail(res, 404, '消息不存在', 'NOT_FOUND');
  ok(res, row);
});

router.post('/messages', requireAnyAuth, (req, res) => {
  const data = normalizeMessage(req.body || {});
  const err = validateMessage(data);
  if (err) return fail(res, 400, err);
  const t = now();
  const info = db.prepare(
    'INSERT INTO messages (source, title, content, status, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(data.source, data.title, data.content, data.status, data.note, t, t);
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(info.lastInsertRowid);
  ok(res, row, 201);
});

function updateMessage(req, res) {
  const id = parseId(req.params.id);
  if (!id) return fail(res, 400, 'ID 不合法');
  const existing = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  if (!existing) return fail(res, 404, '消息不存在', 'NOT_FOUND');
  const body = req.body || {};
  if (!['source', 'title', 'content', 'status', 'note'].some((k) => body[k] !== undefined)) {
    return fail(res, 400, '没有可更新的字段（可更新 source/title/content/status/note）');
  }
  const data = normalizeMessage(body, existing);
  const err = validateMessage(data);
  if (err) return fail(res, 400, err);
  db.prepare(
    'UPDATE messages SET source = ?, title = ?, content = ?, status = ?, note = ?, updated_at = ? WHERE id = ?'
  ).run(data.source, data.title, data.content, data.status, data.note, now(), id);
  ok(res, db.prepare('SELECT * FROM messages WHERE id = ?').get(id));
}

router.put('/messages/:id', requireAnyAuth, updateMessage);
router.patch('/messages/:id', requireAnyAuth, updateMessage);

router.delete('/messages/:id', requireAnyAuth, (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return fail(res, 400, 'ID 不合法');
  const info = db.prepare('DELETE FROM messages WHERE id = ?').run(id);
  if (!info.changes) return fail(res, 404, '消息不存在', 'NOT_FOUND');
  ok(res, { id });
});

/* ==================== 文件管理（会话 或 API Key） ==================== */

function fileUrlFor(storedName) {
  return `/d/${storedName}`;
}

router.get('/files', requireAnyAuth, (req, res) => {
  const { page, pageSize, offset } = pagination(req);
  const where = [];
  const params = [];
  if (req.query.source) {
    where.push('source = ?');
    params.push(String(req.query.source));
  }
  if (req.query.q) {
    const like = `%${String(req.query.q).replace(/[%_]/g, (m) => '\\' + m)}%`;
    where.push("(title LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\' OR source LIKE ? ESCAPE '\\')");
    params.push(like, like, like);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db.prepare(`SELECT COUNT(*) AS c FROM files ${whereSql}`).get(...params).c;
  const items = db.prepare(`SELECT * FROM files ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...params, pageSize, offset);
  ok(res, { items, total, page, pageSize });
});

router.get('/files/:id', requireAnyAuth, (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return fail(res, 400, 'ID 不合法');
  const row = db.prepare('SELECT * FROM files WHERE id = ?').get(id);
  if (!row) return fail(res, 404, '文件不存在', 'NOT_FOUND');
  ok(res, row);
});

/** 兼容：无文件时 multer 直接跳过；有文件时上传到 UPLOAD_DIR */
const maybeUpload = (req, res, next) => {
  if (req.is('multipart/form-data')) return upload.single('file')(req, res, next);
  return next();
};

router.post('/files', requireAnyAuth, maybeUpload, (req, res) => {
  // multer 出错时，错误会走统一错误处理
  const body = req.body || {};
  let title = str(body.title).trim();
  let source = str(body.source).trim();
  let url = str(body.url).trim();
  let size = body.size !== undefined ? Number(body.size) : 0;
  let storedName = null;

  if (req.file) {
    storedName = req.file.filename;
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
    ['链接（url）', url, 1000],
  ]);
  if (lenErr) {
    removeStoredFile(storedName);
    return fail(res, 400, lenErr);
  }

  const t = now();
  const info = db.prepare('INSERT INTO files (title, source, size, url, stored_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(title, source, Math.round(size), url, storedName, t, t);
  const row = db.prepare('SELECT * FROM files WHERE id = ?').get(info.lastInsertRowid);
  ok(res, row, 201);
});

function updateFile(req, res) {
  const id = parseId(req.params.id);
  if (!id) return fail(res, 400, 'ID 不合法');
  const existing = db.prepare('SELECT * FROM files WHERE id = ?').get(id);
  if (!existing) return fail(res, 404, '文件不存在', 'NOT_FOUND');
  const body = req.body || {};

  let title = body.title !== undefined ? str(body.title).trim() : existing.title;
  let source = body.source !== undefined ? str(body.source).trim() : existing.source;
  let url = body.url !== undefined ? str(body.url).trim() : existing.url;
  let size = body.size !== undefined && body.size !== '' ? Number(body.size) : existing.size;
  let storedName = existing.stored_name;
  let oldStored = null;

  if (req.file) {
    oldStored = existing.stored_name;
    storedName = req.file.filename;
    size = req.file.size;
    url = fileUrlFor(storedName);
    // 标题未传时保留原标题，不覆盖
  }

  if (!title) return fail(res, 400, '标题（title）不能为空');
  if (!url) return fail(res, 400, '链接（url）不能为空');
  if (!Number.isFinite(size) || size < 0) size = 0;
  const lenErr = checkLen([
    ['标题（title）', title, 100],
    ['来源（source）', source, 100],
    ['链接（url）', url, 1000],
  ]);
  if (lenErr) {
    if (req.file) removeStoredFile(req.file.filename);
    return fail(res, 400, lenErr);
  }

  db.prepare('UPDATE files SET title = ?, source = ?, size = ?, url = ?, stored_name = ?, updated_at = ? WHERE id = ?')
    .run(title, source, Math.round(size), url, storedName, now(), id);
  if (oldStored) removeStoredFile(oldStored);
  ok(res, db.prepare('SELECT * FROM files WHERE id = ?').get(id));
}

router.put('/files/:id', requireAnyAuth, maybeUpload, updateFile);
router.patch('/files/:id', requireAnyAuth, maybeUpload, updateFile);

router.delete('/files/:id', requireAnyAuth, (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return fail(res, 400, 'ID 不合法');
  const row = db.prepare('SELECT * FROM files WHERE id = ?').get(id);
  if (!row) return fail(res, 404, '文件不存在', 'NOT_FOUND');
  db.prepare('DELETE FROM files WHERE id = ?').run(id);
  if (row.stored_name) removeStoredFile(row.stored_name);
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

/** 导出全量备份：SQLite 全部业务表 + uploads 下已上传文件（base64），单 JSON 文件 */
router.get('/backup', requireSession, (_req, res, next) => {
  try {
    const dump = {
      app: BACKUP_APP,
      format: BACKUP_FORMAT,
      exportedAt: now(),
      tables: {
        users: db.prepare('SELECT * FROM users').all(),
        api_keys: db.prepare('SELECT * FROM api_keys').all(),
        messages: db.prepare('SELECT * FROM messages').all(),
        files: db.prepare('SELECT * FROM files').all(),
      },
      uploads: {},
    };
    for (const name of fs.readdirSync(UPLOAD_DIR)) {
      if (!UPLOAD_FILE_RE.test(name)) continue;
      const p = path.join(UPLOAD_DIR, name);
      const st = fs.statSync(p);
      if (st.isFile()) dump.uploads[name] = fs.readFileSync(p).toString('base64');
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
  restoreUpload.single('file')(req, res, (err) => {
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

      // 1) 数据库整表替换（单事务，任一条失败全部回滚）
      const restoreDb = db.transaction(() => {
        db.exec('DELETE FROM messages; DELETE FROM files; DELETE FROM api_keys; DELETE FROM users;');
        const insUser = db.prepare('INSERT INTO users (id, username, password_hash, created_at, updated_at) VALUES (@id, @username, @password_hash, @created_at, @updated_at)');
        for (const r of users) {
          insUser.run({ id: r.id ?? 1, username: r.username, password_hash: r.password_hash, created_at: r.created_at, updated_at: r.updated_at });
        }
        const insKey = db.prepare('INSERT INTO api_keys (id, name, key_prefix, key_hash, enabled, last_used_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
        for (const r of apiKeys) insKey.run(r.id, r.name, r.key_prefix, r.key_hash, r.enabled ? 1 : 0, r.last_used_at ?? null, r.created_at);
        const insMsg = db.prepare('INSERT INTO messages (id, source, title, content, status, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
        for (const r of messages) insMsg.run(r.id, r.source ?? '', r.title, r.content ?? '', r.status ?? '待处理', r.note ?? '', r.created_at, r.updated_at);
        const insFile = db.prepare('INSERT INTO files (id, title, source, size, url, stored_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
        for (const r of files) insFile.run(r.id, r.title, r.source ?? '', r.size ?? 0, r.url, r.stored_name ?? null, r.created_at, r.updated_at);
      });
      restoreDb();

      // 2) 上传文件：写入备份中的文件，删除备份里没有的旧文件
      const keep = new Set(uploads.map(([n]) => n));
      for (const [name, buf] of uploads) fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
      for (const existing of fs.readdirSync(UPLOAD_DIR)) {
        if (keep.has(existing)) continue;
        const p = path.join(UPLOAD_DIR, existing);
        if (fs.statSync(p).isFile()) fs.rmSync(p, { force: true });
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