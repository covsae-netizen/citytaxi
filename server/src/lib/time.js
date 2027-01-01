export const now = () => Date.now();

export function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

export function ceilSec(ms) {
  return Math.max(0, Math.ceil(ms / 1000));
}

/** «3 мин 20 с» — для логов и сообщений. */
export function humanDuration(seconds) {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  if (m <= 0) return `${s} с`;
  return s ? `${m} мин ${s} с` : `${m} мин`;
}
