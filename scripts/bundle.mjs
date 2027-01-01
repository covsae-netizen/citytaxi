/**
 * Сборка архива для деплоя: release/citytaxi-<дата>.zip
 * Внутри: server, client, driver, admin, shared, config, scripts, docs, deploy + package.json.
 * Без node_modules, data, backups, assets (исходники картинок).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'release');
const stamp = new Date().toISOString().slice(0, 10);
const zipPath = path.join(OUT, `citytaxi-${stamp}.zip`);

const INCLUDE = [
  'package.json',
  'package-lock.json',
  'README.md',
  'server',
  'client',
  'driver',
  'admin',
  'shared',
  'config',
  'scripts',
  'docs',
  'deploy',
];

const EXCLUDE_DIRS = new Set(['node_modules', 'data', 'backups', 'release', 'assets', '.git']);

fs.mkdirSync(OUT, { recursive: true });
if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

const files = [];
function walk(rel) {
  const abs = path.join(ROOT, rel);
  const st = fs.statSync(abs);
  if (st.isDirectory()) {
    for (const entry of fs.readdirSync(abs)) {
      if (EXCLUDE_DIRS.has(entry)) continue;
      walk(path.join(rel, entry));
    }
  } else {
    files.push(rel);
  }
}

for (const item of INCLUDE) {
  if (fs.existsSync(path.join(ROOT, item))) walk(item);
}

console.log(`Файлов: ${files.length}`);

if (process.platform === 'win32') {
  // Compress-Archive не умеет список файлов — пакуем каталоги целиком
  const dirs = INCLUDE.filter((i) => fs.existsSync(path.join(ROOT, i)) && fs.statSync(path.join(ROOT, i)).isDirectory());
  const plain = INCLUDE.filter((i) => fs.existsSync(path.join(ROOT, i)) && fs.statSync(path.join(ROOT, i)).isFile());
  const staging = path.join(ROOT, 'release', '_stage');
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true });
  for (const f of plain) fs.copyFileSync(path.join(ROOT, f), path.join(staging, f));
  for (const d of dirs) {
    copyDir(path.join(ROOT, d), path.join(staging, d));
  }
  execFileSync('powershell', [
    '-NoProfile',
    '-Command',
    `Compress-Archive -Path '${staging}\\*' -DestinationPath '${zipPath}' -Force`,
  ]);
  fs.rmSync(staging, { recursive: true, force: true });
} else {
  execFileSync('zip', ['-r', '-q', zipPath, ...INCLUDE, '-x', '*/node_modules/*', '*/data/*', '*/backups/*'], {
    cwd: ROOT,
  });
}

const mb = (fs.statSync(zipPath).size / 1024 / 1024).toFixed(1);
console.log(`Готово: ${zipPath} (${mb} МБ)`);

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src)) {
    if (EXCLUDE_DIRS.has(entry)) continue;
    const s = path.join(src, entry);
    const d = path.join(dest, entry);
    if (fs.statSync(s).isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}
