import { ctx } from '../ctx.js';
import { LruTtl } from '../lib/lru.js';
import { haversine, etaSeconds } from '../../../shared/geo.js';

const cache = new LruTtl(800, 10 * 60 * 1000);
const UA = 'CityTaxi/0.1 (noncommercial city service; Seversk)';

const key = (a, b) =>
  `${a.lat.toFixed(4)},${a.lon.toFixed(4)};${b.lat.toFixed(4)},${b.lon.toFixed(4)}`;

/** Маршрут через OSRM. Возвращает null при любой ошибке — вызывающий делает fallback. */
export async function route(from, to) {
  const k = key(from, to);
  const hit = cache.get(k);
  if (hit) return hit;

  try {
    const { url, timeoutMs } = ctx.cfg.osrm;
    const target =
      `${url}/route/v1/driving/${from.lon},${from.lat};${to.lon},${to.lat}` +
      '?overview=full&geometries=geojson&steps=false&alternatives=false';
    const res = await fetch(target, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'User-Agent': UA, Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`osrm ${res.status}`);
    const data = await res.json();
    const r = data.routes && data.routes[0];
    if (!r || !Number.isFinite(r.distance)) throw new Error('osrm: нет маршрута');

    const coords = (r.geometry?.coordinates || []).map(([lon, lat]) => [lon, lat]);
    const step = Math.max(1, Math.ceil(coords.length / 500));
    const out = {
      distanceM: Math.round(r.distance),
      durationS: Math.round(r.duration),
      geometry: coords.filter((_, i) => i % step === 0),
      source: 'osrm',
    };
    cache.set(k, out);
    return out;
  } catch (e) {
    ctx.log.warn(`OSRM недоступен, fallback: ${e.message}`);
    return null;
  }
}

export function estimate(from, to) {
  const d = Math.round(haversine(from, to) * 1.35);
  return { distanceM: d, durationS: etaSeconds(d), geometry: null, source: 'estimate' };
}
