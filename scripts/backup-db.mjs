/**
 * Безопасный бэкап SQLite: использует официальный backup API,
 * поэтому копия консистентна даже при работающем сервере.
 *
 *   node scripts/backup-db.mjs [папка]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbPath = process.env.DB_PATH || path.join(ROOT, 'data', 'citytaxi.db');
const outDir = process.argv[2] || path.join(ROOT, 'backups');
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

fs.mkdirSync(outDir, { recursive: true });
const target = path.join(outDir, `citytaxi-${stamp}.db`);

const db = new Database(dbPath, { readonly: true });
await db.backup(target);
db.close();

const { size } = fs.statSync(target);
console.log(`Бэкап готов: ${target} (${(size / 1024).toFixed(0)} КБ)`);
