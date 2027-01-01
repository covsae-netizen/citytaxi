import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EVENTS } from '../../shared/protocol.js';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return walk(full);
    return full.endsWith('.js') ? [full] : [];
  });
}

const KNOWN = new Set(Object.values(EVENTS));
const EMIT_RE = /\.emit\(\s*['"]([a-zA-Z0-9_:]+)['"]/g;
const HANDLER_RE = /\bon\(\s*socket\s*,\s*['"]([a-zA-Z0-9_:]+)['"]/g;

test('все emit-события сервера описаны в shared/protocol.js', () => {
  const unknown = [];
  for (const file of walk(SRC)) {
    const code = fs.readFileSync(file, 'utf8');
    for (const m of code.matchAll(EMIT_RE)) {
      if (!KNOWN.has(m[1])) unknown.push(`${path.basename(file)}: ${m[1]}`);
    }
  }
  assert.deepEqual(unknown, [], `Неизвестные события: ${unknown.join(', ')}`);
});

test('все входящие события имеют обработчик и описание в протоколе', () => {
  const handled = new Set();
  for (const file of walk(SRC)) {
    const code = fs.readFileSync(file, 'utf8');
    for (const m of code.matchAll(HANDLER_RE)) handled.add(m[1]);
  }
  assert.ok(handled.size >= 10, `Найдено только ${handled.size} обработчиков`);
  for (const ev of handled) {
    assert.ok(KNOWN.has(ev), `Обработчик ${ev} отсутствует в протоколе`);
  }
});
