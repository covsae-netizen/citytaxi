import { ctx } from '../ctx.js';
import * as driversRepo from '../db/repo/drivers.js';
import * as ordersRepo from '../db/repo/orders.js';
import { toDevice } from './events.js';
import { requeue } from './orderMachine.js';
import { haversine, etaSeconds, bearing } from '../../../shared/geo.js';

const UNSTABLE_AFTER_MS = 30 * 1000;

/** GPS от водителя: обновляем позицию и транслируем её пассажиру активного заказа. */
export function onLocation(deviceId, loc) {
  const prev = driversRepo.byId(deviceId);
  if (!prev) return null;

  const lat = Number(loc.lat);
  const lon = Number(loc.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  const nowT = Date.now();
  const heading = Number.isFinite(loc.heading) ? ((Number(loc.heading) % 360) + 360) % 360 : null;
  const speed = Number.isFinite(loc.speed) ? Math.max(0, Number(loc.speed)) : null;
  const accuracy = Number.isFinite(loc.accuracy) ? Math.max(0, Number(loc.accuracy)) : null;

  const updated = driversRepo.updateLocation(deviceId, { lat, lon, heading, speed, accuracy, at: nowT });

  const order = ordersRepo.activeByDriver(deviceId);

  // GPS вернулся после тоннеля/двора
  if (prev.status === 'unstable') {
    const restored = driversRepo.clearUnstable(deviceId, order ? order.id : null);
    toDevice(deviceId, 'driver:status_changed', {
      status: restored.status,
      reason: 'gps_restored',
    });
    if (order) {
      toDevice(order.passenger_device, 'order:driver_unstable', {
        orderId: order.id,
        recovered: true,
        message: 'Связь с водителем восстановлена',
      });
    }
  }

  if (!order) return updated;

  const point = { lat, lon };
  const pickup = { lat: order.from_lat, lon: order.from_lon };
  const dropoff = { lat: order.to_lat, lon: order.to_lon };
  const toPickupM = Math.round(haversine(point, pickup) * 1.35);
  const toDropoffM = Math.round(haversine(point, dropoff) * 1.35);
  const isRide = order.status === 'in_progress';

  toDevice(order.passenger_device, 'order:driver_position', {
    orderId: order.id,
    lat,
    lon,
    bearing: heading ?? bearing(point, isRide ? dropoff : pickup),
    speed,
    accuracy,
    at: nowT,
    etaToPickupS: isRide ? 0 : etaSeconds(toPickupM),
    distanceToPickupM: toPickupM,
    etaToDropoffS: etaSeconds(toDropoffM),
  });

  return updated;
}

/**
 * Sweeper присутствия:
 *  - GPS нет > 30 c → unstable (заказ держим);
 *  - GPS нет > 180 c → заказ возвращается в пул, водитель уходит в offline.
 */
export function sweepPresence(nowMs = Date.now()) {
  const stale = driversRepo.listStale(nowMs - UNSTABLE_AFTER_MS);

  for (const d of stale) {
    const order = ordersRepo.activeByDriver(d.device_id);

    if (d.status !== 'unstable') {
      const marked = driversRepo.markUnstable(d.device_id, nowMs);
      toDevice(d.device_id, 'driver:status_changed', {
        status: 'unstable',
        reason: 'gps_lost',
        graceSec: Math.round(ctx.cfg.features.driverRequeueAfterSec ?? 180),
      });
      if (order) {
        toDevice(order.passenger_device, 'order:driver_unstable', {
          orderId: order.id,
          gpsLostSec: Math.round((nowMs - (d.location_at || nowMs)) / 1000),
          holdSec: Math.round(ctx.cfg.features.driverRequeueAfterSec ?? 180),
          message: 'Связь с водителем пропала, держим заказ',
        });
      }
      ctx.log.warn(`Водитель ${marked?.name || d.device_id} потерял GPS`);
      continue;
    }

    const lostFor = nowMs - (d.unstable_since || nowMs);
    if (lostFor <= (ctx.cfg.features.driverRequeueAfterSec ?? 180) * 1000) continue;

    if (order) {
      requeue(order, 'driver_unreachable', 'system', null);
      ctx.log.warn(`Заказ ${order.short_code} возвращён в пул: водитель не на связи`);
    }
    driversRepo.goOffline(d.device_id);
    toDevice(d.device_id, 'driver:status_changed', { status: 'offline', reason: 'gps_lost' });
  }
}
