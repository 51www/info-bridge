/* 加载本地 .env（若存在）。
   优先级：真实环境变量 > .env 文件（process.loadEnvFile 不会覆盖已存在的变量）。
   测试时可用 IB_NO_ENV=1 跳过 .env。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = process.env.IB_ENV_FILE || path.join(root, '.env');

if (process.env.IB_NO_ENV !== '1' && fs.existsSync(envFile)) {
  try {
    process.loadEnvFile(envFile);
  } catch (e) {
    console.warn('[info-bridge] 读取 .env 失败：', e.message);
  }
}