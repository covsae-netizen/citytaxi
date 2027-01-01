import { ctx } from '../ctx.js';
import * as ordersRepo from '../db/repo/orders.js';
import * as driversRepo from '../db/repo/drivers.js';
import * as reviewsRepo from '../db/repo/reviews.js';
import { toDevice } from './events.js';
import {
  listFeedFor,
  broadcastNewOrder,
  broadcastOrderUpdated,
  broadcastOrderRemoved,
  presenceStats,
} from './dispatch.js';
import { pricing } from './pricing.js';
import { resolveRoute } from './geo.js';
import { haversine, etaSeconds, inBBox } from '../../../shared/geo.js';
import { uuid, shortCode } from '../lib/ids.js';
import { CHAT_PRESETS } from '../../../shared/protocol.js';

const ok = (data = {}) => ({ ok: true, data });
const fail = (code, message, details) =>
  ({ ok: false, code, message, ...(details ? { details } : {}) });

const idem = new Map(); // `${device}:${key}` -> orderId

function pruneIdem() {
  const nowT = Date.now();
  for (const [k, id] of idem) {
    const row = ordersRepo.byId(id);
    if (!row || nowT - row.created_at > 5 * 60 * 1000) idem.delete(k);
  }
}

function sanitizeText(value, max = 200) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function point(p) {
  if (!p) return null;
  const lat = Number(p.lat);
  const lon = Number(p.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const address = sanitizeText(p.address, 200);
  if (!address) return null;
  return {
    lat,
    lon,
    address,
    entrance: p.entrance ? sanitizeText(p.entrance, 120) : null,
  };
}

function feedSnapshot(deviceId) {
  return { items: listFeedFor(deviceId), serverNow: Date.now() };
}

/* ---------------------------------------------------------------- создание */

export async function createOrder(passengerDevice, input = {}) {
  const from = point(input.from);
  const to = point(input.to);
  if (!from || !to) return fail('BAD_PAYLOAD', 'Укажите точки «Откуда» и «Куда»');
  if (!inBBox(from, ctx.cfg.city.bbox)) return fail('BAD_PAYLOAD', 'Точка А вне зоны обслуживания');
  if (!inBBox(to, ctx.cfg.city.bbox)) return fail('BAD_PAYLOAD', 'Точка Б вне зоны обслуживания');
  if (haversine(from, to) < 100) return fail('BAD_PAYLOAD', 'Точки А и Б слишком близко');

  const active = ordersRepo.activeByPassenger(passengerDevice);
  if (active) {
    return fail('ALREADY_HAVE_ORDER', 'У вас уже есть активный заказ', {
      orderId: active.id,
      status: active.status,
    });
  }

  const idemKey = input.idempotencyKey ? `${passengerDevice}:${String(input.idempotencyKey)}` : null;
  if (idemKey && idem.has(idemKey)) {
    const prev = ordersRepo.byId(idem.get(idemKey));
    if (prev && Date.now() - prev.created_at < 5 * 60 * 1000) {
      return ok({ orderId: prev.id, order: ordersRepo.dto(prev), duplicate: true });
    }
  }

  const route = await resolveRoute(from, to, input.osrmRoute);
  const suggested = pricing.suggested(route.distanceM, route.durationS);
  const boostTotal = Math.max(
    pricing.boostFloor(),
    Math.min(ctx.cfg.tariff.boost.max, Math.round(Number(input.boostTotal) || 0)),
  );
  const createdAt = Date.now();

  const row = ordersRepo.insert({
    id: uuid(),
    shortCode: shortCode(),
    passengerDevice,
    from,
    to,
    distanceM: route.distanceM,
    durationS: route.durationS,
    geometry: route.geometry,
    comment: input.comment ? sanitizeText(input.comment, 200) : null,
    contact: input.contact ? sanitizeText(input.contact, 60) : null,
    contactKind: ['phone', 'telegram', 'other'].includes(input.contactKind) ? input.contactKind : 'phone',
    suggestedPrice: suggested,
    price: suggested + boostTotal,
    boostTotal,
    createdAt,
    expiresAt: createdAt + ctx.cfg.tariff.search.ttlSec * 1000,
  });

  if (idemKey) {
    idem.set(idemKey, row.id);
    pruneIdem();
  }

  ordersRepo.logEvent(row.id, 'created', 'passenger', passengerDevice, {
    price: suggested,
    route: route.source,
    distanceM: route.distanceM,
  });

  const d = ordersRepo.dto(row);
  toDevice(passengerDevice, 'order:created', { orderId: row.id, order: d });
  broadcastNewOrder(row);
  toDevice(passengerDevice, 'order:search_stats', {
    orderId: row.id,
    status: 'searching',
    searchedSec: 0,
    price: suggested,
    ...presenceStats(from),
  });

  ctx.log.info(`Заказ ${row.short_code} создан (${route.distanceM} м, ${suggested} ₽)`);
  return ok({ orderId: row.id, order: d });
}

/* ---------------------------------------------------------------- принятие */

export function accept(driverDevice, orderId) {
  const drv = driversRepo.byId(driverDevice);
  if (driversRepo.isBanned(drv)) return fail('FORBIDDEN', 'Доступ приостановлен администратором');
  if (!driversRepo.hasProfile(drv)) return fail('NO_PROFILE', 'Заполните данные автомобиля');
  if (drv.status !== 'online') return fail('NOT_ONLINE', 'Выйдите на линию, чтобы принимать заказы', { status: drv.status });

  const order = ordersRepo.byId(orderId);
  if (!order) return fail('NOT_FOUND', 'Заказ не найден');
  if (order.passenger_device === driverDevice) return fail('FORBIDDEN', 'Нельзя принять собственный заказ');
  if (order.status !== 'searching') {
    toDevice(driverDevice, 'feed:accepted_by_other', { orderId, reason: 'already_taken', removed: true });
    return fail('TAKE_FAILED', 'Заказ уже забрали', { orderId });
  }

  const nowT = Date.now();
  const hasPos = drv.lat != null && drv.lon != null;
  const distanceM = hasPos
    ? Math.round(haversine({ lat: drv.lat, lon: drv.lon }, { lat: order.from_lat, lon: order.from_lon }))
    : null;
  const etaS = distanceM != null ? etaSeconds(distanceM * 1.35) : null;

  // атомарный захват: проигравший получает null
  const taken = ordersRepo.tryAccept({
    orderId,
    driverDevice,
    acceptedAt: nowT,
    distanceM,
    etaS,
  });
  if (!taken) {
    toDevice(driverDevice, 'feed:accepted_by_other', { orderId, reason: 'already_taken', removed: true });
    return fail('TAKE_FAILED', 'Заказ уже забрали', { orderId });
  }

  driversRepo.setBusy(driverDevice, orderId);
  ordersRepo.logEvent(orderId, 'accepted', 'driver', driverDevice, { distanceM, etaS });

  const full = driversRepo.byId(driverDevice);

  toDevice(taken.passenger_device, 'order:driver_assigned', {
    orderId,
    version: taken.version,
    status: 'accepted',
    acceptedAt: nowT,
    price: taken.price,
    driver: driversRepo.publicCard(full),
    driverPosition: full.lat != null
      ? { lat: full.lat, lon: full.lon, bearing: full.heading, speed: full.speed, at: full.location_at }
      : null,
    etaToPickupS: etaS,
    etaToPickupAt: etaS ? nowT + etaS * 1000 : null,
  });

  toDevice(driverDevice, 'order:assigned', {
    ...ordersRepo.dto(taken),
    passenger: { contact: taken.passenger_contact, contactKind: taken.passenger_contact_kind },
    pickup: { distanceM, durationS: etaS },
    chatPresets: CHAT_PRESETS.driver,
  });

  broadcastOrderRemoved(orderId, 'accepted');
  ctx.log.info(`Заказ ${taken.short_code} принят водителем ${full.name}`);
  return ok({ order: ordersRepo.dto(taken) });
}

/* ---------------------------------------------------------------- шаги */

export function arrive(driverDevice, orderId) {
  const order = ordersRepo.byId(orderId);
  if (!order) return fail('NOT_FOUND', 'Заказ не найден');
  if (order.driver_device !== driverDevice) return fail('FORBIDDEN', 'Это не ваш заказ');
  if (order.status !== 'accepted') {
    return fail('INVALID_TRANSITION', 'Нельзя отметить прибытие в этом статусе', { status: order.status });
  }

  const nowT = Date.now();
  const updated = ordersRepo.patch(orderId, { status: 'arrived', arrived_at: nowT });
  const freeWaitingUntil = pricing.freeWaitingUntil(nowT);

  const payload = {
    orderId,
    version: updated.version,
    status: 'arrived',
    arrivedAt: nowT,
    freeWaitingUntil,
    waitingFee: 0,
    waitingSeconds: 0,
    totalNow: updated.price,
  };
  toDevice(updated.passenger_device, 'order:status', payload);
  toDevice(driverDevice, 'order:status', payload);
  ordersRepo.logEvent(orderId, 'arrived', 'driver', driverDevice);

  return ok({ freeWaitingUntil, status: 'arrived', version: updated.version });
}

export function startRide(driverDevice, orderId) {
  const order = ordersRepo.byId(orderId);
  if (!order) return fail('NOT_FOUND', 'Заказ не найден');
  if (order.driver_device !== driverDevice) return fail('FORBIDDEN', 'Это не ваш заказ');
  if (order.status !== 'arrived') {
    return fail('INVALID_TRANSITION', 'Сначала отметьте «На месте»', { status: order.status });
  }

  const nowT = Date.now();
  const waitingSeconds = pricing.waitingSecondsAt(nowT, order.arrived_at);
  const waitingFee = pricing.feeForWaitingSeconds(waitingSeconds);

  const updated = ordersRepo.patch(orderId, {
    status: 'in_progress',
    started_at: nowT,
    waiting_seconds: waitingSeconds,
    waiting_fee: waitingFee,
  });
  ordersRepo.logEvent(orderId, 'started', 'driver', driverDevice, { waitingSeconds, waitingFee });

  const payload = {
    orderId,
    version: updated.version,
    status: 'in_progress',
    startedAt: nowT,
    waitingSeconds,
    waitingFee,
    totalNow: pricing.total({ price: updated.price, waitingFee }),
    etaToDropoffAt: updated.route_duration_s
      ? nowT + (updated.route_duration_s + waitingSeconds) * 1000
      : null,
  };
  toDevice(updated.passenger_device, 'order:status', payload);
  toDevice(driverDevice, 'order:status', payload);

  return ok({ status: 'in_progress', waitingFee, version: updated.version });
}

export function completeRide(driverDevice, orderId) {
  const order = ordersRepo.byId(orderId);
  if (!order) return fail('NOT_FOUND', 'Заказ не найден');
  if (order.driver_device !== driverDevice) return fail('FORBIDDEN', 'Это не ваш заказ');
  if (order.status !== 'in_progress') {
    return fail('INVALID_TRANSITION', 'Поездка ещё не начата', { status: order.status });
  }

  const nowT = Date.now();
  const waitingFee = order.waiting_fee;
  const total = pricing.total({
    price: order.price,
    waitingFee,
    cancelFee: order.cancel_fee,
  });

  const updated = ordersRepo.patch(orderId, {
    status: 'completed',
    completed_at: nowT,
    total_price: total,
  });

  driversRepo.incCompleted(driverDevice);
  driversRepo.setIdle(driverDevice);
  ordersRepo.logEvent(orderId, 'completed', 'driver', driverDevice, { total, waitingFee });

  const driver = driversRepo.byId(driverDevice);
  const receipt = {
    orderId,
    shortCode: updated.short_code,
    version: updated.version,
    status: 'completed',
    completedAt: nowT,
    breakdown: {
      ride: order.price,
      waiting: waitingFee,
      cancelFee: order.cancel_fee,
    },
    total,
    waitingSeconds: order.waiting_seconds,
    route: { distanceM: order.route_distance_m, durationS: order.route_duration_s },
    driver: driversRepo.publicCard(driver),
    canRate: true,
  };

  toDevice(updated.passenger_device, 'order:completed', receipt);
  toDevice(driverDevice, 'order:completed', receipt);
  toDevice(driverDevice, 'driver:status_changed', { status: 'online', reason: 'ride_completed' });
  toDevice(driverDevice, 'feed:snapshot', feedSnapshot(driverDevice));

  return ok({ receipt });
}

/* ---------------------------------------------------------------- отмены */

export function cancelByPassenger(passengerDevice, orderId, reason = 'changed_plans') {
  const order = ordersRepo.byId(orderId);
  if (!order) return fail('NOT_FOUND', 'Заказ не найден');
  if (order.passenger_device !== passengerDevice) return fail('FORBIDDEN', 'Это не ваш заказ');
  if (!['searching', 'accepted', 'arrived'].includes(order.status)) {
    return fail('INVALID_TRANSITION', 'Заказ уже нельзя отменить', { status: order.status });
  }

  const nowT = Date.now();

  if (order.status === 'searching') {
    const updated = ordersRepo.patch(orderId, {
      status: 'cancelled',
      cancelled_at: nowT,
      cancelled_by: 'passenger',
      cancel_reason: reason,
    });
    broadcastOrderRemoved(orderId, 'passenger_cancelled');
    toDevice(passengerDevice, 'order:cancelled', {
      orderId,
      version: updated.version,
      status: 'cancelled',
      by: 'passenger',
      reason,
      fee: 0,
      cancelledAt: nowT,
    });
    ordersRepo.logEvent(orderId, 'cancelled', 'passenger', passengerDevice, { reason, phase: 'searching' });
    return ok({ status: 'cancelled', fee: 0 });
  }

  const fee = pricing.cancelFee(order.status);
  const updated = ordersRepo.patch(orderId, {
    status: 'cancelled',
    cancelled_at: nowT,
    cancelled_by: 'passenger',
    cancel_reason: reason,
    cancel_fee: fee,
    total_price: fee,
  });

  const driverDevice = order.driver_device;
  if (driverDevice) {
    driversRepo.setIdle(driverDevice);
    toDevice(driverDevice, 'order:passenger_cancelled', {
      orderId,
      version: updated.version,
      by: 'passenger',
      reason,
      compensation: fee,
      message: 'Пассажир отменил заказ',
      sound: 'cancel',
      vibrate: [200, 100, 200],
    });
    toDevice(driverDevice, 'driver:status_changed', { status: 'online', reason: 'order_cancelled' });
    toDevice(driverDevice, 'feed:snapshot', feedSnapshot(driverDevice));
  }

  toDevice(passengerDevice, 'order:cancelled', {
    orderId,
    version: updated.version,
    status: 'cancelled',
    by: 'passenger',
    reason,
    fee,
    cancelledAt: nowT,
  });
  ordersRepo.logEvent(orderId, 'cancelled', 'passenger', passengerDevice, { reason, fee, phase: order.status });

  return ok({ status: 'cancelled', fee });
}

/** Возврат заказа в общий пул (водитель отказался / пропал со связи). */
export function requeue(order, systemReason, actor = 'driver', actorDevice = null, humanReason = null) {
  const nowT = Date.now();
  const ttlMs = ctx.cfg.tariff.search.requeueTtlSec * 1000;

  const updated = ordersRepo.patch(order.id, {
    status: 'searching',
    driver_device: null,
    accepted_at: null,
    arrived_at: null,
    started_at: null,
    urgent: 1,
    requeue_count: order.requeue_count + 1,
    expires_at: nowT + ttlMs,
    waiting_fee: 0,
    waiting_seconds: 0,
    cancel_fee: 0,
    total_price: null,
    driver_distance_m: null,
    driver_eta_s: null,
  });

  toDevice(order.passenger_device, 'order:status', {
    orderId: order.id,
    version: updated.version,
    status: 'searching',
    urgent: true,
    reason: systemReason,
    rematch: true,
    message: 'Ищем другую машину',
    driver: null,
    driverPosition: null,
    expiresAt: updated.expires_at,
    price: updated.price,
  });

  broadcastOrderUpdated(updated, { reason: systemReason, highlight: true });
  ordersRepo.logEvent(order.id, 'requeued', actor, actorDevice, { reason: systemReason, humanReason });

  return updated;
}

export function cancelByDriver(driverDevice, orderId, reason = 'other') {
  const order = ordersRepo.byId(orderId);
  if (!order) return fail('NOT_FOUND', 'Заказ не найден');
  if (order.driver_device !== driverDevice) return fail('FORBIDDEN', 'Это не ваш заказ');
  if (!['accepted', 'arrived'].includes(order.status)) {
    return fail('INVALID_TRANSITION', 'Заказ нельзя вернуть в поиск', { status: order.status });
  }

  requeue(order, 'driver_cancelled', 'driver', driverDevice, reason);
  driversRepo.setIdle(driverDevice);
  driversRepo.incCancelled(driverDevice);

  toDevice(driverDevice, 'order:requeued', { orderId, reason: 'driver_cancelled' });
  toDevice(driverDevice, 'driver:status_changed', { status: 'online', reason: 'order_cancelled' });
  toDevice(driverDevice, 'feed:snapshot', feedSnapshot(driverDevice));

  return ok({ requeued: true, orderId });
}

export function passengerNoShow(driverDevice, orderId) {
  const order = ordersRepo.byId(orderId);
  if (!order) return fail('NOT_FOUND', 'Заказ не найден');
  if (order.driver_device !== driverDevice) return fail('FORBIDDEN', 'Это не ваш заказ');
  if (order.status !== 'arrived') {
    return fail('INVALID_TRANSITION', 'Сначала отметьте «На месте»', { status: order.status });
  }

  const freeUntil = pricing.freeWaitingUntil(order.arrived_at);
  const nowT = Date.now();
  if (nowT < freeUntil) {
    return fail('INVALID_TRANSITION', 'Бесплатное ожидание ещё идёт', { freeWaitingUntil: freeUntil });
  }

  const updated = ordersRepo.patch(orderId, {
    status: 'cancelled',
    cancelled_at: nowT,
    cancelled_by: 'driver',
    cancel_reason: 'passenger_no_show',
    cancel_fee: 0,
  });

  driversRepo.setIdle(driverDevice);
  driversRepo.incCancelled(driverDevice);
  ordersRepo.logEvent(orderId, 'cancelled', 'driver', driverDevice, { reason: 'passenger_no_show' });

  toDevice(order.passenger_device, 'order:cancelled', {
    orderId,
    version: updated.version,
    status: 'cancelled',
    by: 'driver',
    reason: 'passenger_no_show',
    message: 'Водитель уехал: пассажир не вышел',
    fee: 0,
    cancelledAt: nowT,
  });
  toDevice(driverDevice, 'order:completed', {
    orderId,
    status: 'cancelled',
    reason: 'passenger_no_show',
    breakdown: { ride: 0, waiting: 0, cancelFee: 0 },
    total: 0,
    backToFeed: true,
  });
  toDevice(driverDevice, 'driver:status_changed', { status: 'online', reason: 'no_show' });
  toDevice(driverDevice, 'feed:snapshot', feedSnapshot(driverDevice));

  return ok({ cancelled: true });
}

/* ---------------------------------------------------------------- торг */

export function boost(passengerDevice, orderId, delta) {
  const order = ordersRepo.byId(orderId);
  if (!order) return fail('NOT_FOUND', 'Заказ не найден');
  if (order.passenger_device !== passengerDevice) return fail('FORBIDDEN', 'Это не ваш заказ');
  if (order.status !== 'searching') {
    return fail('INVALID_TRANSITION', 'Цену можно менять только во время поиска', { status: order.status });
  }

  const step = Number(delta);
  if (step !== 20 && step !== -10) return fail('BAD_PAYLOAD', 'Шаг цены — +20 или −10 ₽');

  const next = pricing.clampBoost(order.boost_total, step);
  if (next === order.boost_total) {
    return ok({ price: order.price, boostTotal: order.boost_total, unchanged: true });
  }

  const price = order.suggested_price + next;
  const updated = ordersRepo.patch(orderId, { boost_total: next, price });
  ordersRepo.logEvent(orderId, 'boost', 'passenger', passengerDevice, { from: order.boost_total, to: next });

  toDevice(passengerDevice, 'order:price_updated', {
    orderId,
    version: updated.version,
    price,
    boostTotal: next,
    suggestedPrice: order.suggested_price,
    boostSteps: next / ctx.cfg.tariff.boost.step,
    expiresAt: updated.expires_at,
  });
  broadcastOrderUpdated(updated, { highlight: true });

  return ok({ price, boostTotal: next });
}

/* ---------------------------------------------------------------- таймауты */

export function expireSearch(order, reason = 'no_drivers') {
  if (!order || order.status !== 'searching') return null;
  const nowT = Date.now();
  const updated = ordersRepo.patch(order.id, {
    status: 'cancelled',
    cancelled_at: nowT,
    cancelled_by: 'system',
    cancel_reason: reason,
  });
  broadcastOrderRemoved(order.id, reason);
  toDevice(order.passenger_device, 'order:cancelled', {
    orderId: order.id,
    version: updated.version,
    status: 'cancelled',
    by: 'system',
    reason,
    message: 'Машин не нашлось. Попробуйте поднять цену или заказать позже.',
    cancelledAt: nowT,
  });
  ordersRepo.logEvent(order.id, 'cancelled', 'system', null, { reason });
  return updated;
}

/* ---------------------------------------------------------------- админ */

export function cancelBySystem(orderId, reason = 'admin_cancel') {
  const order = ordersRepo.byId(orderId);
  if (!order) return fail('NOT_FOUND', 'Заказ не найден');
  if (!['searching', 'accepted', 'arrived', 'in_progress'].includes(order.status)) {
    return fail('INVALID_TRANSITION', 'Заказ уже закрыт', { status: order.status });
  }

  const nowT = Date.now();
  const updated = ordersRepo.patch(orderId, {
    status: 'cancelled',
    cancelled_at: nowT,
    cancelled_by: 'system',
    cancel_reason: reason,
  });

  const driverDevice = order.driver_device;
  if (driverDevice) {
    driversRepo.setIdle(driverDevice);
    toDevice(driverDevice, 'order:passenger_cancelled', {
      orderId,
      version: updated.version,
      by: 'system',
      reason,
      message: 'Заказ снят администратором',
      sound: 'cancel',
      vibrate: [200, 100, 200],
    });
    toDevice(driverDevice, 'driver:status_changed', { status: 'online', reason: 'admin_cancel' });
    toDevice(driverDevice, 'feed:snapshot', feedSnapshot(driverDevice));
  }

  broadcastOrderRemoved(orderId, 'admin_cancel');
  toDevice(order.passenger_device, 'order:cancelled', {
    orderId,
    version: updated.version,
    status: 'cancelled',
    by: 'system',
    reason,
    message: 'Заказ отменён оператором',
    cancelledAt: nowT,
  });
  ordersRepo.logEvent(orderId, 'cancelled', 'system', null, { reason, by: 'admin' });

  return ok({ status: 'cancelled', orderId });
}

/* ---------------------------------------------------------------- оценки */

export function submitRating(passengerDevice, orderId, rating, tags = [], comment = null) {
  const order = ordersRepo.byId(orderId);
  if (!order) return fail('NOT_FOUND', 'Заказ не найден');
  if (order.passenger_device !== passengerDevice) return fail('FORBIDDEN', 'Это не ваш заказ');
  if (order.status !== 'completed') return fail('INVALID_TRANSITION', 'Оценить можно только завершённую поездку');
  if (rating !== 1 && rating !== -1) return fail('BAD_PAYLOAD', 'Оценка: 1 (лайк) или −1 (дизлайк)');
  if (reviewsRepo.byOrder(orderId)) return ok({ alreadyRated: true });

  const cleanTags = Array.isArray(tags)
    ? tags.map((x) => sanitizeText(x, 40)).filter(Boolean).slice(0, 5)
    : [];

  const res = reviewsRepo.addReview({
    orderId,
    driverDevice: order.driver_device,
    passengerDevice,
    rating,
    tags: cleanTags,
    comment: comment ? sanitizeText(comment, 300) : null,
  });

  if (res.inserted && order.driver_device) {
    const d = driversRepo.byId(order.driver_device);
    if (d) {
      const card = driversRepo.publicCard(d);
      toDevice(order.driver_device, 'driver:stats_updated', {
        rating: card.rating,
        ratingCount: card.rating_count,
        completedCount: card.completed_count,
      });
    }
  }
  return ok({ saved: res.inserted });
}
