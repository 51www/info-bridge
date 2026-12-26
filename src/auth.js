import crypto from 'node:crypto';
import db, { getMeta, setMeta, now } from './db.js';

/* ---------- 密码哈希（scrypt） ---------- */

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password, stored) {
  const [scheme, salt, hash] = String(stored).split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const actual = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

/* ---------- 会话签名密钥（首次启动自动生成并落库） ---------- */

function getSessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  let secret = getMeta('session_secret');
  if (!secret) {
    secret = crypto.randomBytes(32).toString('hex');
    setMeta('session_secret', secret);
  }
  return secret;
}

/* ---------- 会话令牌：base64url(payload).hmac ---------- */

const SESSION_TTL_MS = 7 * 24 * 3600 * 1000; // 7 天

export function createSessionToken(uid = 1) {
  const payload = Buffer.from(JSON.stringify({ uid, exp: Date.now() + SESSION_TTL_MS })).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (!data.exp || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

/* ---------- API Key ---------- */

export function generateApiKey() {
  const plain = `ib_${crypto.randomBytes(24).toString('base64url')}`;
  return { plain, prefix: plain.slice(0, 10), hash: hashApiKey(plain) };
}

export function hashApiKey(plain) {
  return crypto.createHash('sha256').update(String(plain)).digest('hex');
}

export function findApiKey(plain) {
  if (!plain) return null;
  const row = db.prepare('SELECT * FROM api_keys WHERE key_hash = ? AND enabled = 1').get(hashApiKey(plain));
  return row || null;
}

/* ---------- 初始化管理员账号 ---------- */

export function ensureAdmin() {
  const existing = db.prepare('SELECT id FROM users WHERE id = 1').get();
  if (existing) return;
  const username = process.env.ADMIN_USERNAME || 'admin';
  const password = process.env.ADMIN_PASSWORD || 'admin123456';
  const t = now();
  db.prepare('INSERT INTO users (id, username, password_hash, created_at, updated_at) VALUES (1, ?, ?, ?, ?)')
    .run(username, hashPassword(password), t, t);
  console.log(`[info-bridge] 已创建默认管理员账号：${username} / ${password}（请登录后尽快修改密码）`);
}