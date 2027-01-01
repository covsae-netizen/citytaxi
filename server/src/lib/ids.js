import { randomUUID } from 'node:crypto';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const uuid = () => randomUUID();

/** Короткий человекочитаемый код заказа: A7K3 */
export function shortCode(len = 4) {
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  }
  return out;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value) {
  if (typeof value !== 'string') return false;
  if (UUID_RE.test(value)) return true;
  // мягкий режим: любой стабильный id длиной 8..64 (старые клиенты, тесты)
  return /^[A-Za-z0-9_-]{8,64}$/.test(value);
}
