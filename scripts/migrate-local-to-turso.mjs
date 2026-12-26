#!/usr/bin/env node
/* 把本地 SQLite（data/info-bridge.db）里的数据迁移到 Turso。
   用法：
     node scripts/migrate-local-to-turso.mjs [--from data/info-bridge.db] [--overwrite]
   - 目标库读取环境变量 TURSO_DATABASE_URL / TURSO_AUTH_TOKEN（会读取项目根目录 .env）
   - 迁移的表：users、api_keys、messages、files（保留原 ID）；meta（会话密钥）不迁移
   - uploads/ 里的文件仍留在本机 DATA_DIR/uploads（Turso 只存数据库）
   - 目标库若已有业务数据，需要加 --overwrite 才会覆盖 */
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { ROOT_DIR, DATA_DIR, USING_TURSO, DB_TARGET, initDb, batch, get } from '../src/db.js';

const args = process.argv.slice(2);
const overwrite = args.includes('--overwrite');
const fromIdx = args.indexOf('--from');
const fromPath = fromIdx >= 0 && args[fromIdx + 1]
  ? path.resolve(process.cwd(), args[fromIdx + 1])
  : path.join(DATA_DIR, 'info-bridge.db');

if (!USING_TURSO) {
  console.error('未配置 TURSO_DATABASE_URL（请在 .env 或环境变量里设置），中止。');
  process.exit(1);
}
if (!fs.existsSync(fromPath)) {
  console.error(`找不到本地数据库文件：${fromPath}`);
  process.exit(1);
}

const src = createClient({ url: `file:${fromPath}` });
const srcAll = async (sql) => (await src.execute(sql)).rows.map((r) => ({ ...r }));

console.log(`源库：${fromPath}`);
console.log(`目标：${DB_TARGET}`);

const TABLES = {
  users: ['id', 'username', 'password_hash', 'created_at', 'updated_at'],
  api_keys: ['id', 'name', 'key_prefix', 'key_hash', 'enabled', 'last_used_at', 'created_at'],
  messages: ['id', 'source', 'title', 'content', 'status', 'note', 'created_at', 'updated_at'],
  files: ['id', 'title', 'source', 'size', 'url', 'stored_name', 'created_at', 'updated_at'],
};

// 目标库建表（幂等）
await initDb();

const existing = {};
for (const t of Object.keys(TABLES)) {
  try {
    existing[t] = Number((await get(`SELECT COUNT(*) AS c FROM ${t}`)).c);
  } catch {
    existing[t] = 0;
  }
}
console.log('目标库现有行数：', existing);
const hasBusinessData = existing.users > 1 || existing.api_keys > 0 || existing.messages > 0 || existing.files > 0;
if (hasBusinessData && !overwrite) {
  console.error('目标库已有业务数据，如确认要覆盖请加 --overwrite 重新执行。');
  process.exit(1);
}

const stmts = [];
const summary = {};
for (const [table, cols] of Object.entries(TABLES)) {
  const rows = await srcAll(`SELECT ${cols.join(', ')} FROM ${table} ORDER BY id`);
  summary[table] = rows.length;
  stmts.push({ sql: `DELETE FROM ${table}` });
  for (const r of rows) {
    stmts.push({
      sql: `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      args: cols.map((c) => (r[c] === undefined ? null : r[c])),
    });
  }
}

await batch(stmts);
console.log('迁移完成，写入行数：', summary);

// 回读校验
const after = {};
for (const t of Object.keys(TABLES)) after[t] = Number((await get(`SELECT COUNT(*) AS c FROM ${t}`)).c);
console.log('目标库回读行数：', after);
const okAll = Object.keys(TABLES).every((t) => after[t] === summary[t]);
console.log(okAll ? '✅ 校验通过' : '❌ 行数不一致，请检查');
process.exit(okAll ? 0 : 1);