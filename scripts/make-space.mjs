/**
 * Сборка каталога release/space для Hugging Face Spaces (Docker, бесплатный CPU).
 *
 *   npm run space
 *   cd release/space && git init && ... && git push space main
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'release', 'space');

const COPY = ['server', 'client', 'driver', 'admin', 'shared', 'config', 'scripts'];
const FILES = ['package.json', 'package-lock.json'];
const EXCLUDE = new Set(['node_modules', 'data', 'backups', 'release', 'assets', '.git', '_mobile.html']);

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src)) {
    if (EXCLUDE.has(entry)) continue;
    const s = path.join(src, entry);
    const d = path.join(dest, entry);
    if (fs.statSync(s).isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

for (const file of FILES) fs.copyFileSync(path.join(ROOT, file), path.join(OUT, file));
for (const dir of COPY) copyDir(path.join(ROOT, dir), path.join(OUT, dir));

fs.copyFileSync(path.join(ROOT, 'deploy', 'huggingface', 'Dockerfile'), path.join(OUT, 'Dockerfile'));
fs.copyFileSync(path.join(ROOT, 'deploy', 'huggingface', 'README.md'), path.join(OUT, 'README.md'));

fs.writeFileSync(
  path.join(OUT, '.dockerignore'),
  ['node_modules', 'data', 'backups', 'release', 'assets', '.git', '*.log'].join('\n') + '\n',
);

fs.writeFileSync(path.join(OUT, '.gitignore'), 'node_modules/\ndata/\nbackups/\n');

console.log(`Готово: ${OUT}`);
console.log('Дальше:');
console.log('  cd release/space');
console.log('  git init && git add . && git commit -m "CityTaxi" && git branch -M main');
console.log('  git remote add space https://ЛОГИН:ТОКЕН@huggingface.co/spaces/ЛОГИН/citytaxi');
console.log('  git push space main');
