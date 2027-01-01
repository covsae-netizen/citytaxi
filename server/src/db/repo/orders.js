import { ctx } from '../../ctx.js';
import { uuid, shortCode } from '../../lib/ids.js';

export const ACTIVE_STATUSES_SQL = "('searching','accepted','arrived','in_progress')";

const PATCHABLE = new Set([
  'status', 'urgent', 'requeue_count', 'driver_device',
  'accepted_at', 'arrived_at', 'started_at', 'completed_at', 'cancelled_at',
  'cancelled_by', 'cancel_reason', 'cancel_fee',
  'price', 'boost_total', 'waiting_fee', 'waiting_seconds', 'total_price',
  'expires_at', 'driver_distance_m', 'driver_eta_s',
  'route_distance_m', 'route_duration_s', 'route_geometry',
  'comment', 'passenger_contact', 'passenger_contact_kind',
  'from_address', 'from_entrance', 'to_address', 'to_entrance',
]);

const norm = (v) => (v === true ? 1 : v === false ? 0 : v);

export function byId(id) {
  if (!id) return null;
  return ctx.db.prepare('SELECT * FROM orders WHERE id = ?').get(id) || null;
}

export function insert(o) {
  const row = {
    id: o.id,
    short_code: o.shortCode,
    version: 1,
    passenger_device: o.passengerDevice,
    passenger_contact: o.contact ?? null,
    passenger_contact_kind: o.contactKind ?? null,
    driver_device: null,
    status: 'searching',
    urgent: 0,
    requeue_count: 0,
    from_lat: o.from.lat,
    from_lon: o.from.lon,
    from_address: o.from.address,
    from_entrance: o.from.entrance ?? null,
    to_lat: o.to.lat,
    to_lon: o.to.lon,
    to_address: o.to.address,
    to_entrance: o.to.entrance ?? null,
    route_distance_m: o.distanceM,
    route_duration_s: o.durationS,
    route_geometry: o.geometry ? JSON.stringify(o.geometry) : null,
    comment: o.comment ?? null,
    suggested_price: o.suggestedPrice,
    price: o.price ?? o.suggestedPrice,
    boost_total: o.boostTotal ?? 0,
    waiting_fee: 0,
    waiting_seconds: 0,
    created_at: o.createdAt,
    expires_at: o.expiresAt,
  };
  const cols = Object.keys(row);
  const sql = `INSERT INTO orders (${cols.join(', ')}) VALUES (${cols.map((c) => '@' + c).join(', ')})`;
  ctx.db.prepare(sql).run(row);
  return byId(o.id);
}

export function patch(id, fields) {
  const entries = Object.entries(fields).filter(([k, v]) => PATCHABLE.has(k) && v !== undefined);
  if (!entries.length) return byId(id);
  const sets = entries.map(([k]) => `${k} = @${k}`);
  const params = { id };
  for (const [k, v] of entries) params[k] = norm(v);
  const res = ctx.db
    .prepare(`UPDATE orders SET ${sets.join(', ')}, version = version + 1 WHERE id = @id`)
    .run(params);
  return res.changes ? byId(id) : null;
}

/**
 * Атомарный захват заказа. changes === 1 — победа; иначе заказ уже забрали/отменили.
 * Именно этот запрос защищает от гонки двух водителей.
 */
export function tryAccept({ orderId, driverDevice, acceptedAt, distanceM, etaS }) {
  const res = ctx.db
    .prepare(
      `UPDATE orders
          SET driver_device = @driverDevice, status = 'accepted', accepted_at = @acceptedAt,
              driver_distance_m = @distanceM, driver_eta_s = @etaS, version = version + 1
        WHERE id = @orderId AND status = 'searching' AND driver_device IS NULL`,
    )
    .run({ orderId, driverDevice, acceptedAt, distanceM, etaS });
  return res.changes === 1 ? byId(orderId) : null;
}

export function activeByPassenger(deviceId) {
  return (
    ctx.db
      .prepare(
        `SELECT * FROM orders
          WHERE passenger_device = ? AND status IN ${ACTIVE_STATUSES_SQL}
          ORDER BY created_at DESC LIMIT 1`,
      )
      .get(deviceId) || null
  );
}

export function activeByDriver(deviceId) {
  return (
    ctx.db
      .prepare(
        `SELECT * FROM orders
          WHERE driver_device = ? AND status IN ('accepted','arrived','in_progress')
          ORDER BY created_at DESC LIMIT 1`,
      )
      .get(deviceId) || null
  );
}

export function listSearching(excludeOrderIds = []) {
  const rows = ctx.db
    .prepare(`SELECT * FROM orders WHERE status = 'searching' ORDER BY urgent DESC, created_at ASC`)
    .all();
  if (!excludeOrderIds.length) return rows;
  const skip = new Set(excludeOrderIds);
  return rows.filter((r) => !skip.has(r.id));
}

export function listByStatus(status) {
  return ctx.db.prepare('SELECT * FROM orders WHERE status = ?').all(status);
}

export function listExpired(nowMs) {
  return ctx.db
    .prepare(`SELECT * FROM orders WHERE status = 'searching' AND expires_at IS NOT NULL AND expires_at <= ?`)
    .all(nowMs);
}

export function listActive() {
  return ctx.db
    .prepare(
      `SELECT * FROM orders
        WHERE status IN ('searching','accepted','arrived','in_progress')
        ORDER BY created_at DESC`,
    )
    .all();
}

export function listRecent({ statuses = null, limit = 50, offset = 0 } = {}) {
  if (statuses && statuses.length) {
    const ph = statuses.map(() => '?').join(',');
    return ctx.db
      .prepare(`SELECT * FROM orders WHERE status IN (${ph}) ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .all(...statuses, limit, offset);
  }
  return ctx.db
    .prepare('SELECT * FROM orders ORDER BY created_at DESC LIMIT ? OFFSET ?')
    .all(limit, offset);
}

export function eventsFor(orderId, limit = 100) {
  return ctx.db
    .prepare('SELECT * FROM order_events WHERE order_id = ? ORDER BY id DESC LIMIT ?')
    .all(orderId, limit);
}

export function countByStatusSince(status, sinceMs) {
  const row = ctx.db
    .prepare('SELECT COUNT(*) AS c FROM orders WHERE status = ? AND created_at >= ?')
    .get(status, sinceMs);
  return row?.c ?? 0;
}

export function lastCompletedByPassenger(deviceId, limit = 10) {
  return ctx.db
    .prepare(
      `SELECT * FROM orders WHERE passenger_device = ? AND status IN ('completed','cancelled')
        ORDER BY created_at DESC LIMIT ?`,
    )
    .all(deviceId, limit);
}

export function logEvent(orderId, type, actor, actorDevice = null, payload = null) {
  try {
    ctx.db
      .prepare(
        `INSERT INTO order_events (order_id, type, actor, actor_device, payload, created_at)
         VALUES (?,?,?,?,?,?)`,
      )
      .run(orderId, type, actor, actorDevice, payload ? JSON.stringify(payload) : null, Date.now());
  } catch (e) {
    ctx.log.warn(`order_events fail: ${e.message}`);
  }
}

/** Единый DTO заказа (camelCase, без приватных полей). */
export function dto(r) {
  if (!r) return null;
  return {
    orderId: r.id,
    shortCode: r.short_code,
    version: r.version,
    status: r.status,
    urgent: !!r.urgent,
    requeueCount: r.requeue_count,
    from: { lat: r.from_lat, lon: r.from_lon, address: r.from_address, entrance: r.from_entrance },
    to: { lat: r.to_lat, lon: r.to_lon, address: r.to_address, entrance: r.to_entrance },
    route: r.route_distance_m
      ? {
          distanceM: r.route_distance_m,
          durationS: r.route_duration_s,
          geometry: r.route_geometry ? safeParse(r.route_geometry) : null,
        }
      : null,
    comment: r.comment,
    suggestedPrice: r.suggested_price,
    price: r.price,
    boostTotal: r.boost_total,
    waitingFee: r.waiting_fee,
    waitingSeconds: r.waiting_seconds,
    totalPrice: r.total_price,
    cancelReason: r.cancel_reason,
    cancelledBy: r.cancelled_by,
    cancelFee: r.cancel_fee,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    acceptedAt: r.accepted_at,
    arrivedAt: r.arrived_at,
    startedAt: r.started_at,
    completedAt: r.completed_at,
    cancelledAt: r.cancelled_at,
    driverDistanceM: r.driver_distance_m,
    driverEtaS: r.driver_eta_s,
  };
}

function safeParse(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export { uuid, shortCode };
