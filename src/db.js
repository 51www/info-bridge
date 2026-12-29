import './env.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = process.env.DATA_DIR || path.join(ROOT_DIR, 'data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/* ------------------------------------------------------------------
   数据库：Turso（远端 libSQL）或本地 SQLite 文件
   - 配置了 TURSO_DATABASE_URL（+ TURSO_AUTH_TOKEN）时连 Turso；
   - 否则回落到本地文件 DATA_DIR/info-bridge.db（本地开发 / 测试用）。
   ------------------------------------------------------------------ */

const TURSO_URL = (process.env.TURSO_DATABASE_URL || '').trim();
const TURSO_TOKEN = (process.env.TURSO_AUTH_TOKEN || '').trim();
export const USING_TURSO = !!TURSO_URL;
export const DB_TARGET = USING_TURSO ? TURSO_URL : `file:${path.join(DATA_DIR, 'info-bridge.db')}`;

export const client = createClient(
  USING_TURSO ? { url: TURSO_URL, authToken: TURSO_TOKEN } : { url: DB_TARGET }
);

/* ---------------- 查询辅助：把 libSQL 结果转成普通对象 ---------------- */

function rowToObject(columns, row) {
  if (!columns || !columns.length) return { ...row };
  const o = {};
  for (const c of columns) o[c] = row[c];
  return o;
}

/** 查询多行：返回对象数组 */
export async function all(sql, args = []) {
  const rs = await client.execute({ sql, args });
  return rs.rows.map((r) => rowToObject(rs.columns, r));
}

/** 查询单行：没有返回 null */
export async function get(sql, args = []) {
  const rs = await client.execute({ sql, args });
  return rs.rows.length ? rowToObject(rs.columns, rs.rows[0]) : null;
}

/** 执行写语句：返回 { changes, lastInsertRowid } */
export async function run(sql, args = []) {
  const rs = await client.execute({ sql, args });
  return { changes: Number(rs.rowsAffected || 0), lastInsertRowid: Number(rs.lastInsertRowid ?? 0) };
}

/** 事务批量执行（全部成功或全部回滚）；stmts: [{ sql, args? }] */
export async function batch(stmts) {
  return client.batch(stmts.map((s) => ({ sql: s.sql, args: s.args || [] })), 'write');
}

/* ---------------- 表结构 ---------------- */

export const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY CHECK (id = 1),
    username      TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS api_keys (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    name         TEXT NOT NULL,
    key_prefix   TEXT NOT NULL,
    key_hash     TEXT NOT NULL UNIQUE,
    enabled      INTEGER NOT NULL DEFAULT 1,
    last_used_at TEXT,
    created_at   TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS messages (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    source     TEXT NOT NULL DEFAULT '',
    title      TEXT NOT NULL,
    content    TEXT NOT NULL DEFAULT '',
    status     TEXT NOT NULL DEFAULT '待处理',
    note       TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS files (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT NOT NULL,
    source      TEXT NOT NULL DEFAULT '',
    app_type    TEXT NOT NULL DEFAULT '',
    size        INTEGER NOT NULL DEFAULT 0,
    url         TEXT NOT NULL,
    stored_name TEXT,
    fixed       INTEGER NOT NULL DEFAULT 0,
    fixed_token TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS file_blobs (
    stored_name TEXT PRIMARY KEY,
    content     BLOB NOT NULL,
    size        INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_messages_source ON messages(source)',
  'CREATE INDEX IF NOT EXISTS idx_messages_status ON messages(status)',
];

/** 初始化表结构 + 旧库迁移（服务启动时调用一次） */
export async function initDb() {
  for (const sql of SCHEMA_STATEMENTS) await client.execute(sql);
  // 旧库迁移：files 表补列（source 来源 / app_type 应用类型 / fixed 固定链接标记 / fixed_token 固定链接凭证）
  const cols = await all("SELECT name FROM pragma_table_info('files')");
  const missing = [
    ['source', "ALTER TABLE files ADD COLUMN source TEXT NOT NULL DEFAULT ''"],
    ['app_type', "ALTER TABLE files ADD COLUMN app_type TEXT NOT NULL DEFAULT ''"],
    ['fixed', 'ALTER TABLE files ADD COLUMN fixed INTEGER NOT NULL DEFAULT 0'],
    ['fixed_token', 'ALTER TABLE files ADD COLUMN fixed_token TEXT'],
  ];
  for (const [name, sql] of missing) {
    if (!cols.some((c) => c.name === name)) await client.execute(sql);
  }
  await client.execute('CREATE UNIQUE INDEX IF NOT EXISTS idx_files_fixed_token ON files(fixed_token)');
}

/** 当前本地时间，格式 YYYY-MM-DD HH:mm:ss */
export function now() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export async function getMeta(key) {
  const row = await get('SELECT value FROM meta WHERE key = ?', [key]);
  return row ? row.value : null;
}

export async function setMeta(key, value) {
  await run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, value]);
}

/* ---------------- 上传文件内容：直接存库，实例重建/重新部署都不丢 ---------------- */

export async function putBlob(storedName, buf) {
  await run(
    'INSERT INTO file_blobs (stored_name, content, size, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(stored_name) DO UPDATE SET content = excluded.content, size = excluded.size',
    [storedName, buf, buf.length, now()]
  );
}

/** 读出文件内容；不存在返回 null */
export async function getBlob(storedName) {
  const row = await get('SELECT content FROM file_blobs WHERE stored_name = ?', [storedName]);
  if (!row || row.content === null || row.content === undefined) return null;
  return toBuffer(row.content);
}

export async function deleteBlob(storedName) {
  await run('DELETE FROM file_blobs WHERE stored_name = ?', [storedName]);
}

/** 列出库中保存的文件名 */
export async function listBlobNames() {
  const rows = await all('SELECT stored_name FROM file_blobs ORDER BY stored_name');
  return rows.map((r) => r.stored_name);
}

function toBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  return Buffer.from(String(value), 'utf8');
}

export default client;