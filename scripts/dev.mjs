/**
 * Dev-раннер: перезапускает сервер при изменениях, но аккуратно —
 * старый процесс получает SIGINT и успевает закрыть SQLite.
 * (node --watch на Windows роняет native-модуль better-sqlite3 при рестарте.)
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WATCH = ['server/src', 'config', 'shared'].map((p) => path.join(ROOT, p));

let child = null;
let shuttingDown = false;
let timer = 0;

function start() {
  child = spawn(process.execPath, [path.join(ROOT, 'server/src/index.js')], {
    cwd: ROOT,
    stdio: 'inherit',
    env: process.env,
  });
  child.on('exit', (code, signal) => {
    if (!shuttingDown && code !== 0 && signal !== 'SIGINT') {
      console.error(`[dev] сервер завершился с кодом ${code}`);
    }
  });
}

function restart() {
  if (!child) {
    start();
    return;
  }
  const old = child;
  child = null;
  const killTimer = setTimeout(() => old.kill('SIGKILL'), 5000);
  old.once('exit', () => {
    clearTimeout(killTimer);
    if (!shuttingDown) start();
  });
  old.kill('SIGINT');
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(restart, 250);
}

start();

for (const dir of WATCH) {
  if (!fs.existsSync(dir)) continue;
  try {
    fs.watch(dir, { recursive: true }, schedule);
  } catch (e) {
    console.warn(`[dev] не удалось следить за ${dir}: ${e.message}`);
  }
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    shuttingDown = true;
    child?.kill('SIGINT');
    setTimeout(() => process.exit(0), 500);
  });
}

console.log('[dev] следим за server/src, config, shared');
