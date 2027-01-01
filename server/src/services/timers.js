import { ctx } from '../ctx.js';
import * as ordersRepo from '../db/repo/orders.js';
import * as geoCache from '../db/repo/geoCache.js';
import { toDevice } from './events.js';
import { pricing } from './pricing.js';
import { expireSearch } from './orderMachine.js';
import { sweepPresence } from './presence.js';
import { presenceStats } from './dispatch.js';

let timer = null;
let tick = 0;

export function startSweeper() {
  if (timer) return timer;
  timer = setInterval(runTick, 1000);
  timer.unref?.();
  return timer;
}

export function stopSweeper() {
  if (timer) clearInterval(timer);
  timer = null;
}

function runTick() {
  const nowMs = Date.now();
  tick += 1;
  try {
    tickWaiting(nowMs);
    if (tick % 5 === 0) {
      tickRide(nowMs);
      tickSearchStats(nowMs);
      sweepPresence(nowMs);
    }
    if (tick % 10 === 0) tickExpire(nowMs);
    if (tick % 600 === 0) geoCache.prune();
  } catch (e) {
    ctx.log.error(`sweeper: ${e.message}`, e);
  }
}

/** Таймер бесплатного/платного ожидания — раз в секунду обеим сторонам. */
function tickWaiting(nowMs) {
  const rows = ordersRepo.listByStatus('arrived');
  for (const o of rows) {
    const freeUntil = pricing.freeWaitingUntil(o.arrived_at);
    const freeRemainingSec = Math.max(0, Math.ceil((freeUntil - nowMs) / 1000));
    const waitingSeconds = pricing.waitingSecondsAt(nowMs, o.arrived_at);
    const waitingFee = pricing.feeForWaitingSeconds(waitingSeconds);

    let version = o.version;
    if (waitingFee !== o.waiting_fee) {
      const updated = ordersRepo.patch(o.id, {
        waiting_seconds: waitingSeconds,
        waiting_fee: waitingFee,
      });
      if (updated) version = updated.version;
    }

    const payload = {
      orderId: o.id,
      version,
      phase: waitingSeconds > 0 ? 'paid' : 'free',
      freeRemainingSec,
      freeUntil,
      paidSeconds: waitingSeconds,
      waitingSeconds,
      waitingFee,
      totalNow: o.price + waitingFee,
      serverNow: nowMs,
    };
    toDevice(o.passenger_device, 'order:timer', payload);
    toDevice(o.driver_device, 'order:timer', payload);
  }
}

/** Остаток времени в поездке — раз в 5 секунд. */
function tickRide(nowMs) {
  const rows = ordersRepo.listByStatus('in_progress');
  for (const o of rows) {
    const startedAt = o.started_at || nowMs;
    const elapsed = Math.floor((nowMs - startedAt) / 1000);
    const remain = Math.max(0, (o.route_duration_s || 0) - elapsed);
    const payload = {
      orderId: o.id,
      version: o.version,
      phase: 'ride',
      etaToDropoffS: remain,
      etaToDropoffAt: nowMs + remain * 1000,
      totalNow: o.price + o.waiting_fee,
      serverNow: nowMs,
    };
    toDevice(o.passenger_device, 'order:timer', payload);
    toDevice(o.driver_device, 'order:timer', payload);
  }
}

/** «N машин рядом» во время поиска — пассажиру раз в 5 секунд. */
function tickSearchStats(nowMs) {
  const rows = ordersRepo.listByStatus('searching');
  for (const o of rows) {
    toDevice(o.passenger_device, 'order:search_stats', {
      orderId: o.id,
      status: 'searching',
      searchedSec: Math.round((nowMs - o.created_at) / 1000),
      price: o.price,
      boostTotal: o.boost_total,
      ...presenceStats({ lat: o.from_lat, lon: o.from_lon }),
    });
  }
}

function tickExpire(nowMs) {
  if (!ctx.cfg.features.autoCancelNoDrivers) return;
  for (const o of ordersRepo.listExpired(nowMs)) {
    expireSearch(o, 'no_drivers');
  }
}
