import crypto from 'node:crypto';
import { get, run, getMeta, setMeta, now } from './db.js';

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

/* ---------- 会话签名密钥（首次启动自动生成并落库，进程内缓存） ---------- */

let sessionSecret = process.env.SESSION_SECRET || null;

async function loadSessionSecret() {
  if (sessionSecret) return sessionSecret;
  let secret = await getMeta('session_secret');
  if (!secret) {
    secret = crypto.randomBytes(32).toString('hex');
    await setMeta('session_secret', secret);
  }
  sessionSecret = secret;
  return secret;
}

function requireSecret() {
  if (!sessionSecret) throw new Error('auth 未初始化：请先 await initAuth()');
  return sessionSecret;
}

/* ---------- 会话令牌：base64url(payload).hmac ---------- */

const SESSION_TTL_MS = 7 * 24 * 3600 * 1000; // 7 天

export function createSessionToken(uid = 1) {
  const payload = Buffer.from(JSON.stringify({ uid, exp: Date.now() + SESSION_TTL_MS })).toString('base64url');
  const sig = crypto.createHmac('sha256', requireSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  let expected;
  try {
    expected = crypto.createHmac('sha256', requireSecret()).update(payload).digest('base64url');
  } catch {
    return null;
  }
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

export async function findApiKey(plain) {
  if (!plain) return null;
  const row = await get('SELECT * FROM api_keys WHERE key_hash = ? AND enabled = 1', [hashApiKey(plain)]);
  return row || null;
}

/* ---------- 启动初始化：会话密钥 + 默认管理员账号 ---------- */

export async function initAuth() {
  await loadSessionSecret();
  const existing = await get('SELECT id FROM users WHERE id = 1');
  if (existing) return;
  const username = process.env.ADMIN_USERNAME || 'admin';
  const password = process.env.ADMIN_PASSWORD || 'admin123456';
  const t = now();
  await run('INSERT INTO users (id, username, password_hash, created_at, updated_at) VALUES (1, ?, ?, ?, ?)', [
    username,
    hashPassword(password),
    t,
    t,
  ]);
  console.log(`[info-bridge] 已创建默认管理员账号：${username} / ${password}（请登录后尽快修改密码）`);
}