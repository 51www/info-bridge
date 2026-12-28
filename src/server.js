import './env.js';
import express from 'express';
import path from 'node:path';
import { ROOT_DIR, UPLOAD_DIR, initDb, USING_TURSO, DB_TARGET, getBlob } from './db.js';
import { initAuth } from './auth.js';
import apiRouter from './routes/api.js';
import pagesRouter from './routes/pages.js';

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

app.disable('x-powered-by');
app.set('view engine', 'ejs');
app.set('views', path.join(ROOT_DIR, 'src', 'views'));

/* 轻量 Cookie 解析 */
app.use((req, _res, next) => {
  req.cookies = {};
  const raw = req.headers.cookie;
  if (raw) {
    for (const part of raw.split(';')) {
      const idx = part.indexOf('=');
      if (idx < 0) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      try {
        req.cookies[k] = decodeURIComponent(v);
      } catch {
        req.cookies[k] = v;
      }
    }
  }
  next();
});

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: false, limit: '2mb' }));
app.use('/static', express.static(path.join(ROOT_DIR, 'src', 'public')));

/* 上传文件下载：链接本身即凭证（随机文件名，不可枚举）；内容存数据库，多实例/重启都可用 */
app.get('/d/:name', async (req, res, next) => {
  const name = path.basename(req.params.name);
  if (!/^[a-f0-9]{32}(\.[a-z0-9]{1,16})?$/.test(name)) return res.status(404).send('文件不存在');
  try {
    const buf = await getBlob(name);
    if (buf) {
      res.type(path.extname(name) || 'application/octet-stream');
      res.setHeader('Content-Disposition', `inline; filename="${name}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.send(buf);
    }
    // 兼容旧数据：库里没有内容时回退到本地目录（实例重建后会不存在）
    const filePath = path.join(UPLOAD_DIR, name);
    return res.sendFile(filePath, (err) => {
      if (err && !res.headersSent) res.status(404).send('文件不存在');
    });
  } catch (e) {
    return next(e);
  }
});

app.use('/api', apiRouter);
app.use('/', pagesRouter);

app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: '接口不存在' } });
  }
  res.status(404).send('页面不存在');
});

/* 统一错误处理 */
app.use((err, req, res, _next) => {
  let status = 500;
  let message = '服务器内部错误';
  let code = 'INTERNAL_ERROR';

  if (err?.code === 'LIMIT_FILE_SIZE') {
    status = 413;
    code = 'FILE_TOO_LARGE';
    message = `文件超过大小限制（最大 ${process.env.MAX_UPLOAD_MB || 20} MB）`;
  } else if (err?.type === 'entity.parse.failed') {
    status = 400;
    code = 'INVALID_JSON';
    message = '请求体不是合法的 JSON';
  } else if (err?.type === 'entity.too.large') {
    status = 413;
    code = 'PAYLOAD_TOO_LARGE';
    message = '请求体过大';
  } else if (err instanceof SyntaxError) {
    status = 400;
    code = 'BAD_REQUEST';
    message = '请求格式不正确';
  } else if (err?.code === 'ERR_HTTP_INVALID_STATUS_CODE') {
    status = 500;
  }

  if (status >= 500) console.error(err);
  if (req.path.startsWith('/api/')) {
    return res.status(status).json({ ok: false, error: { code, message } });
  }
  res.status(status).send(message);
});

/* 启动：初始化数据库表结构 + 认证（会话密钥、默认管理员）后再监听 */
await initDb();
await initAuth();

app.listen(PORT, HOST, () => {
  console.log(`[info-bridge] 数据库：${USING_TURSO ? 'Turso 远端（' + DB_TARGET + '）' : '本地文件（' + DB_TARGET + '）'}`);
  console.log(`[info-bridge] 服务已启动：http://localhost:${PORT}`);
});