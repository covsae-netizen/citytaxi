import { ctx } from '../../ctx.js';

export function byId(deviceId) {
  return ctx.db.prepare('SELECT * FROM drivers WHERE device_id = ?').get(deviceId) || null;
}

export function hasProfile(d) {
  return !!(d && d.name && d.name.trim() && d.plate && d.plate.trim());
}

export function upsertProfile(deviceId, p) {
  const now = Date.now();
  ctx.db
    .prepare(
      `INSERT INTO drivers (device_id, name, car_model, car_color, plate, contact, contact_kind, created_at, updated_at)
       VALUES (@deviceId, @name, @carModel, @carColor, @plate, @contact, @contactKind, @now, @now)
       ON CONFLICT(device_id) DO UPDATE SET
         name = excluded.name,
         car_model = excluded.car_model,
         car_color = excluded.car_color,
         plate = excluded.plate,
         contact = excluded.contact,
         contact_kind = excluded.contact_kind,
         updated_at = excluded.updated_at`,
    )
    .run({
      deviceId,
      name: p.name,
      carModel: p.carModel ?? '',
      carColor: p.carColor ?? '',
      plate: p.plate,
      contact: p.contact ?? '',
      contactKind: p.contactKind ?? 'phone',
      now,
    });
  return byId(deviceId);
}

export function setStatus(deviceId, status) {
  ctx.db
    .prepare('UPDATE drivers SET status = ?, updated_at = ? WHERE device_id = ?')
    .run(status, Date.now(), deviceId);
  return byId(deviceId);
}

export function setBusy(deviceId, orderId) {
  ctx.db
    .prepare(
      `UPDATE drivers SET status = 'busy', active_order_id = ?, unstable_since = NULL, updated_at = ?
        WHERE device_id = ?`,
    )
    .run(orderId, Date.now(), deviceId);
  return byId(deviceId);
}

export function setIdle(deviceId) {
  ctx.db
    .prepare(
      `UPDATE drivers SET status = 'online', active_order_id = NULL, unstable_since = NULL, updated_at = ?
        WHERE device_id = ?`,
    )
    .run(Date.now(), deviceId);
  return byId(deviceId);
}

export function updateLocation(deviceId, loc) {
  ctx.db
    .prepare(
      `UPDATE drivers
          SET lat = @lat, lon = @lon, heading = @heading, speed = @speed, accuracy = @accuracy,
              location_at = @at, unstable_since = NULL, updated_at = @at
        WHERE device_id = @deviceId`,
    )
    .run({
      deviceId,
      lat: loc.lat,
      lon: loc.lon,
      heading: loc.heading ?? null,
      speed: loc.speed ?? null,
      accuracy: loc.accuracy ?? null,
      at: loc.at || Date.now(),
    });
  return byId(deviceId);
}

export function listOnLine() {
  return ctx.db.prepare(`SELECT * FROM drivers WHERE status IN ('online','busy')`).all();
}

export function listAll() {
  return ctx.db.prepare('SELECT * FROM drivers ORDER BY updated_at DESC').all();
}

export function isBanned(d) {
  return !!(d && d.banned_until && d.banned_until > Date.now());
}

export function setBanned(deviceId, untilMs) {
  ctx.db
    .prepare(`UPDATE drivers SET banned_until = ?, status = 'offline', active_order_id = NULL WHERE device_id = ?`)
    .run(untilMs, deviceId);
  return byId(deviceId);
}

export function listStale(staleBefore) {
  return ctx.db
    .prepare(
      `SELECT * FROM drivers
        WHERE status IN ('online','busy','unstable')
          AND location_at IS NOT NULL AND location_at < ?`,
    )
    .all(staleBefore);
}

export function markUnstable(deviceId, sinceMs) {
  ctx.db
    .prepare(`UPDATE drivers SET status = 'unstable', unstable_since = COALESCE(unstable_since, ?) WHERE device_id = ?`)
    .run(sinceMs, deviceId);
  return byId(deviceId);
}

export function clearUnstable(deviceId, orderId) {
  const status = orderId ? 'busy' : 'online';
  ctx.db
    .prepare(`UPDATE drivers SET status = ?, unstable_since = NULL WHERE device_id = ?`)
    .run(status, deviceId);
  return byId(deviceId);
}

export function goOffline(deviceId) {
  ctx.db
    .prepare(
      `UPDATE drivers SET status = 'offline', unstable_since = NULL, active_order_id = NULL, updated_at = ?
        WHERE device_id = ?`,
    )
    .run(Date.now(), deviceId);
}

export function incCompleted(deviceId) {
  ctx.db.prepare('UPDATE drivers SET completed_count = completed_count + 1 WHERE device_id = ?').run(deviceId);
}

export function incCancelled(deviceId) {
  ctx.db.prepare('UPDATE drivers SET cancelled_count = cancelled_count + 1 WHERE device_id = ?').run(deviceId);
}

export function setActiveOrder(deviceId, orderId) {
  ctx.db
    .prepare('UPDATE drivers SET active_order_id = ?, updated_at = ? WHERE device_id = ?')
    .run(orderId, Date.now(), deviceId);
}

/** Карточка водителя для пассажира. Рейтинг — производная от лайков/дизлайков (0..5). */
export function publicCard(d) {
  if (!d) return null;
  const rating = d.rating_count > 0 ? +(5 * ((d.rating_sum + d.rating_count) / (2 * d.rating_count))).toFixed(1) : null;
  return {
    deviceId: d.device_id,
    name: d.name,
    carColor: d.car_color,
    carModel: d.car_model,
    plate: d.plate,
    contact: d.contact,
    contactKind: d.contact_kind,
    rating,
    ratingCount: d.rating_count,
    completedCount: d.completed_count,
  };
}
