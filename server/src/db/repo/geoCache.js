import { ctx } from '../../ctx.js';

export function get(key) {
  const row = ctx.db.prepare('SELECT * FROM geo_cache WHERE key = ?').get(key);
  if (!row) return null;
  if (row.expires_at <= Date.now()) {
    ctx.db.prepare('DELETE FROM geo_cache WHERE key = ?').run(key);
    return null;
  }
  ctx.db.prepare('UPDATE geo_cache SET hits = hits + 1 WHERE key = ?').run(key);
  try {
    return JSON.parse(row.payload);
  } catch {
    return null;
  }
}

export function put(key, kind, payload, ttlMs) {
  const now = Date.now();
  ctx.db
    .prepare(
      `INSERT INTO geo_cache (key, kind, payload, created_at, expires_at, hits)
       VALUES (?,?,?,?,?,0)
       ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, expires_at = excluded.expires_at`,
    )
    .run(key, kind, JSON.stringify(payload), now, now + ttlMs);
}

export function prune() {
  ctx.db.prepare('DELETE FROM geo_cache WHERE expires_at <= ?').run(Date.now());
}
