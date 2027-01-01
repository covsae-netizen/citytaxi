import { ctx } from '../../ctx.js';

export function ensure(deviceId, role, ip = null) {
  const now = Date.now();
  ctx.db
    .prepare(
      `INSERT INTO devices (device_id, role, created_at, last_seen_at, last_ip)
       VALUES (@deviceId, @role, @now, @now, @ip)
       ON CONFLICT(device_id) DO UPDATE
         SET last_seen_at = @now,
             role = excluded.role,
             last_ip = COALESCE(excluded.last_ip, devices.last_ip)`,
    )
    .run({ deviceId, role, now, ip });
  return byId(deviceId);
}

export function byId(deviceId) {
  return ctx.db.prepare('SELECT * FROM devices WHERE device_id = ?').get(deviceId) || null;
}

export function touch(deviceId) {
  ctx.db.prepare('UPDATE devices SET last_seen_at = ? WHERE device_id = ?').run(Date.now(), deviceId);
}
