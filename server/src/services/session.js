import { ctx } from '../ctx.js';
import * as ordersRepo from '../db/repo/orders.js';
import * as driversRepo from '../db/repo/drivers.js';
import * as messagesRepo from '../db/repo/messages.js';
import * as reviewsRepo from '../db/repo/reviews.js';
import { listFeedFor, presenceStats } from './dispatch.js';
import { pricing } from './pricing.js';
import { CHAT_PRESETS } from '../../../shared/protocol.js';

export function publicConfig() {
  const t = ctx.cfg.tariff;
  return {
    serverNow: Date.now(),
    city: ctx.cfg.city,
    tariff: {
      version: t.version,
      currency: t.currency,
      baseFare: t.baseFare,
      perKm: t.perKm,
      perMin: t.perMin,
      minimumFare: t.minimumFare,
      roundTo: t.roundTo,
      boost: t.boost,
      freeWaitingSec: t.waiting.freeSec,
      waitingPerMin: t.waiting.perMin,
      cancelFeeAfterArrived: t.cancel.passengerFeeAfterArrived,
      searchTtlSec: t.search.ttlSec,
    },
    features: ctx.cfg.features,
    chatPresets: CHAT_PRESETS,
    mapStyleUrl: ctx.cfg.city.mapStyleUrl,
  };
}

function chatState(orderId, role) {
  if (!orderId) return null;
  return {
    messages: messagesRepo.listByOrder(orderId, 30),
    unreadCount: messagesRepo.unreadCount(orderId, role),
    lastMessageId: messagesRepo.lastMessageId(orderId),
    presets: role === 'passenger' ? CHAT_PRESETS.passenger : CHAT_PRESETS.driver,
  };
}

function timerState(order, nowMs) {
  if (!order) return null;
  if (order.status === 'arrived') {
    const freeUntil = pricing.freeWaitingUntil(order.arrived_at);
    const waitingSeconds = pricing.waitingSecondsAt(nowMs, order.arrived_at);
    return {
      phase: 'waiting',
      freeUntil,
      freeRemainingSec: Math.max(0, Math.ceil((freeUntil - nowMs) / 1000)),
      waitingSeconds,
      waitingFee: order.waiting_fee,
      totalNow: order.price + order.waiting_fee,
    };
  }
  if (order.status === 'in_progress') {
    const startedAt = order.started_at || nowMs;
    const remain = Math.max(0, (order.route_duration_s || 0) - Math.floor((nowMs - startedAt) / 1000));
    return {
      phase: 'ride',
      etaToDropoffS: remain,
      etaToDropoffAt: nowMs + remain * 1000,
      totalNow: order.price + order.waiting_fee,
    };
  }
  return null;
}

export function orderForPassenger(order, nowMs = Date.now()) {
  if (!order) return null;
  const driver = order.driver_device ? driversRepo.publicCard(driversRepo.byId(order.driver_device)) : null;
  return {
    ...ordersRepo.dto(order),
    driver,
    driverPosition:
      driver && driver.deviceId
        ? (() => {
            const d = driversRepo.byId(order.driver_device);
            if (!d || d.lat == null) return null;
            return { lat: d.lat, lon: d.lon, bearing: d.heading, speed: d.speed, at: d.location_at };
          })()
        : null,
    etaToPickupS: order.driver_eta_s,
    timer: timerState(order, nowMs),
    chat: chatState(order.id, 'passenger'),
  };
}

export function orderForDriver(order, nowMs = Date.now()) {
  if (!order) return null;
  const d = order.driver_device ? driversRepo.byId(order.driver_device) : null;
  return {
    ...ordersRepo.dto(order),
    passenger: { contact: order.passenger_contact, contactKind: order.passenger_contact_kind },
    pickup: d && d.lat != null && order.status !== 'searching'
      ? { distanceM: order.driver_distance_m, durationS: order.driver_eta_s }
      : null,
    chatPresets: CHAT_PRESETS.driver,
    timer: timerState(order, nowMs),
    chat: chatState(order.id, 'driver'),
  };
}

export function passengerState(deviceId) {
  const nowMs = Date.now();
  const order = ordersRepo.activeByPassenger(deviceId);
  const lastFinished = !order
    ? ordersRepo
        .lastCompletedByPassenger(deviceId, 1)
        .map((r) => ({ ...ordersRepo.dto(r), canRate: r.status === 'completed' && !reviewsRepo.byOrder(r.id) }))[0] || null
    : null;

  return {
    serverNow: nowMs,
    device: { deviceId, role: 'passenger' },
    city: ctx.cfg.city,
    tariff: publicConfig().tariff,
    features: ctx.cfg.features,
    driversOnline: presenceStats(null).driversFree,
    activeOrder: order ? orderForPassenger(order, nowMs) : null,
    lastOrder: lastFinished,
  };
}

export function driverState(deviceId) {
  const nowMs = Date.now();
  const d = driversRepo.byId(deviceId);
  const order = ordersRepo.activeByDriver(deviceId);
  const card = d ? driversRepo.publicCard(d) : null;

  return {
    serverNow: nowMs,
    device: { deviceId, role: 'driver' },
    profile: d
      ? {
          name: d.name,
          carModel: d.car_model,
          carColor: d.car_color,
          plate: d.plate,
          contact: d.contact,
          contactKind: d.contact_kind,
        }
      : null,
    status: d?.status ?? 'offline',
    stats: {
      rating: card?.rating ?? null,
      ratingCount: d?.rating_count ?? 0,
      completedCount: d?.completed_count ?? 0,
      cancelledCount: d?.cancelled_count ?? 0,
    },
    activeOrder: order ? orderForDriver(order, nowMs) : null,
    feed: { items: listFeedFor(deviceId), serverNow: nowMs },
    serverFlags: {
      unstableAfterSec: 30,
      requeueAfterSec: ctx.cfg.features.driverRequeueAfterSec ?? 180,
      freeWaitingSec: ctx.cfg.tariff.waiting.freeSec,
    },
  };
}
