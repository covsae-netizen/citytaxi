import { ctx } from '../ctx.js';
import * as ordersRepo from '../db/repo/orders.js';
import * as driversRepo from '../db/repo/drivers.js';
import { toFeed } from './events.js';
import { haversine, etaSeconds } from '../../../shared/geo.js';

/** Скрытые конкретным водителем заказы (driver:order_hide), только в памяти. */
const hidden = new Map(); // deviceId -> Map<orderId, untilMs>

export function hideOrder(deviceId, orderId, seconds = 120) {
  let m = hidden.get(deviceId);
  if (!m) {
    m = new Map();
    hidden.set(deviceId, m);
  }
  m.set(orderId, Date.now() + Math.max(10, Math.min(600, seconds)) * 1000);
}

export function isHidden(deviceId, orderId) {
  const m = hidden.get(deviceId);
  if (!m) return false;
  const until = m.get(orderId);
  if (!until) return false;
  if (until <= Date.now()) {
    m.delete(orderId);
    return false;
  }
  return true;
}

export function clearHidden(deviceId) {
  hidden.delete(deviceId);
}

/**
 * Карточка заказа для ленты. Контакт пассажира НЕ передаётся.
 * Расстояние до точки А считает сам клиент водителя (у него есть свой GPS),
 * поэтому карточка одинакова для всех.
 */
export function feedCard(r) {
  return {
    orderId: r.id,
    shortCode: r.short_code,
    version: r.version,
    status: r.status,
    urgent: !!r.urgent,
    requeueCount: r.requeue_count,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    from: { lat: r.from_lat, lon: r.from_lon, address: r.from_address, entrance: r.from_entrance },
    to: { lat: r.to_lat, lon: r.to_lon, address: r.to_address, entrance: r.to_entrance },
    route: r.route_distance_m
      ? { distanceM: r.route_distance_m, durationS: r.route_duration_s }
      : null,
    price: r.price,
    suggestedPrice: r.suggested_price,
    boostTotal: r.boost_total,
    comment: r.comment,
  };
}

export function listFeedFor(deviceId) {
  const rows = ordersRepo.listSearching();
  return rows
    .filter((r) => !isHidden(deviceId, r.id))
    .map(feedCard)
    .sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.createdAt - b.createdAt);
}

export function broadcastNewOrder(row) {
  if (!ctx.cfg.features.feedBroadcast) return;
  toFeed('feed:order_new', feedCard(row));
}

export function broadcastOrderUpdated(row, extra = {}) {
  toFeed('feed:order_updated', { ...feedCard(row), ...extra });
}

export function broadcastOrderRemoved(orderId, reason) {
  toFeed('feed:order_removed', { orderId, reason });
}

/** Сколько машин реально «на линии» (свежий GPS). */
export function presenceStats(point = null, radiusM = 5000) {
  const nowMs = Date.now();
  const list = driversRepo
    .listOnLine()
    .filter((d) => d.lat != null && d.lon != null && nowMs - (d.location_at || 0) < 180000);
  const free = list.filter((d) => d.status === 'online');
  const nearby = point ? free.filter((d) => haversine(point, { lat: d.lat, lon: d.lon }) <= radiusM) : free;
  const etas = nearby.map((d) => etaSeconds(haversine(point, { lat: d.lat, lon: d.lon }) * 1.35));
  return {
    driversOnline: list.length,
    driversFree: free.length,
    driversNearby: nearby.length,
    avgPickupSec: etas.length ? Math.round(etas.reduce((a, b) => a + b, 0) / etas.length) : null,
  };
}
