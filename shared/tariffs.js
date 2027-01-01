/**
 * Тариф — чистая логика, одинаковая на сервере и в браузере.
 * Сервер всегда пересчитывает итог сам; клиент использует это только для превью.
 */

export function roundUp(value, step) {
  return step > 0 ? Math.ceil(value / step) * step : Math.round(value);
}

export function calcSuggested({ distanceM = 0, durationS = 0 }, t) {
  const km = Math.max(0, distanceM) / 1000;
  const minutes = Math.max(0, durationS) / 60;
  const raw = t.baseFare + km * t.perKm + minutes * t.perMin;
  return Math.max(t.minimumFare, roundUp(raw, t.roundTo));
}

/** seconds — сколько секунд прошло с момента прибытия. */
export function calcWaitingFee(seconds, t) {
  const billable = Math.max(0, seconds - t.waiting.freeSec);
  return Math.ceil(billable / 60) * t.waiting.perMin;
}

export function boostMin(t) {
  return -t.boost.floorBelowSuggested;
}

export function clampBoost(currentBoost, delta, t) {
  const next = currentBoost + delta;
  return Math.max(boostMin(t), Math.min(t.boost.max, next));
}

export function calcTotal({ price, waitingFee = 0, cancelFee = 0 }) {
  return Math.max(0, Math.round(price + waitingFee + cancelFee));
}
