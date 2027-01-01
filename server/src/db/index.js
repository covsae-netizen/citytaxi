import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = path.join(HERE, 'migrations');

const MIGRATION_FILES = ['0001_init.sql', '0002_admin.sql'];

export function openDb(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  return db;
}

export function migrate(db) {
  const current = db.pragma('user_version', { simple: true }) || 0;
  if (current >= MIGRATION_FILES.length) return current;

  MIGRATION_FILES.forEach((file, index) => {
    const version = index + 1;
    if (current >= version) return;
    const sql = fs.readFileSync(path.join(MIGRATIONS, file), 'utf8');
    db.exec(sql);
    db.pragma(`user_version = ${version}`);
  });
  return MIGRATION_FILES.length;
}

/** Для тестов: полностью чистая база в памяти. */
export function openMemoryDb() {
  return openDb(':memory:');
}
