/** Геометрия без зависимостей: используется и сервером, и браузером. */

const EARTH_R = 6371000;
const toRad = (d) => (d * Math.PI) / 180;
const toDeg = (r) => (r * 180) / Math.PI;

/** Расстояние по большому кругу, метры. */
export function haversine(a, b) {
  if (!a || !b) return 0;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Начальный азимут от a к b, градусы 0..360 (0 = север). */
export function bearing(a, b) {
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const dLon = toRad(b.lon - a.lon);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** Приблизительная длина маршрута по прямой с коэффициентом извилистости. */
export function approxRoadDistance(a, b, k = 1.35) {
  return Math.round(haversine(a, b) * k);
}

/** Оценка времени в пути при средней скорости (м/с). */
export function etaSeconds(distanceM, speedMps = 8.33) {
  return Math.max(30, Math.round(distanceM / speedMps));
}

export function inBBox(p, box) {
  return (
    !!p && !!box &&
    p.lat >= box.minLat && p.lat <= box.maxLat &&
    p.lon >= box.minLon && p.lon <= box.maxLon
  );
}

export function isValidLatLon(p) {
  return (
    !!p &&
    Number.isFinite(p.lat) && Number.isFinite(p.lon) &&
    Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180
  );
}

/** Лёгкое сглаживание курса (чтобы маркер не дёргался на 180°). */
export function smoothBearing(prev, next) {
  if (prev == null) return next;
  let d = ((next - prev + 540) % 360) - 180;
  return (prev + d * 0.35 + 360) % 360;
}
