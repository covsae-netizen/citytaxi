import { ctx } from '../ctx.js';
import * as geoCache from '../db/repo/geoCache.js';
import { haversine } from '../../../shared/geo.js';

const UA = 'CityTaxi/0.1 (noncommercial city service; Seversk)';

let lastCall = 0;
async function politeFetch(url) {
  const wait = Math.max(0, 1100 - (Date.now() - lastCall));
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
  const res = await fetch(url, {
    signal: AbortSignal.timeout(ctx.cfg.photon.timeoutMs),
    headers: { 'User-Agent': UA, Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`photon ${res.status}`);
  return res.json();
}

function toSuggestion(f) {
  if (!f || !f.geometry || !Array.isArray(f.geometry.coordinates)) return null;
  const [lon, lat] = f.geometry.coordinates;
  const p = f.properties || {};
  const street = p.street || '';
  const house = p.housenumber || '';
  const name = p.name || '';
  const address =
    [street, house].filter(Boolean).join(', ') || name || [p.city, p.district].filter(Boolean).join(', ') || 'Точка на карте';
  return {
    lat,
    lon,
    address,
    label: address,
    street,
    house,
    city: p.city || null,
    district: p.district || null,
    name: name || null,
    osmId: p.osm_id ?? null,
    osmType: p.osm_type ?? null,
  };
}/**
 * Поиск адреса с приоритетом Северска: результаты вне bbox отфильтровываются,
 * остальные сортируются по удалённости от центра/точки опоры.
 */
export async function search(query, { lat, lon, limit = 8 } = {}) {
  const q = String(query || '').trim();
  if (q.length < 3) return [];

  const anchor = {
    lat: Number.isFinite(lat) ? lat : ctx.cfg.city.center.lat,
    lon: Number.isFinite(lon) ? lon : ctx.cfg.city.center.lon,
  };
  const cacheKey = `s:${q.toLowerCase()}:${anchor.lat.toFixed(2)}:${anchor.lon.toFixed(2)}`;
  const cached = geoCache.get(cacheKey);
  if (cached) return cached;

  const b = ctx.cfg.city.bbox;
  // Важно: публичный Photon НЕ поддерживает lang=ru (400 Bad Request) — не передаём lang вовсе.
  const url =
    `${ctx.cfg.photon.url}/api/?q=${encodeURIComponent(q)}` +
    `&lat=${ctx.cfg.city.center.lat}&lon=${ctx.cfg.city.center.lon}` +
    `&limit=25` +
    `&bbox=${b.minLon},${b.minLat},${b.maxLon},${b.maxLat}`;

  try {
    const data = await politeFetch(url);
    const features = (data.features || []).map(toSuggestion).filter(Boolean);
    const withDist = features.map((f) => ({ ...f, distanceM: Math.round(haversine(anchor, f)) }));
    const inCity = withDist.filter(
      (f) => f.lat >= b.minLat && f.lat <= b.maxLat && f.lon >= b.minLon && f.lon <= b.maxLon,
    );
    // сначала точные адреса с номером дома, затем улицы/места
    const list = (inCity.length ? inCity : withDist)
      .sort((a, b2) => {
        const ha = a.house ? 0 : 1;
        const hb = b2.house ? 0 : 1;
        return ha - hb || a.distanceM - b2.distanceM;
      })
      .slice(0, limit);
    geoCache.put(cacheKey, 'photon_search', list, 60 * 60 * 1000);
    return list;
  } catch (e) {
    ctx.log.warn(`Photon search fail: ${e.message}`);
    return [];
  }
}

export async function reverse(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const key = `r:${lat.toFixed(5)}:${lon.toFixed(5)}`;
  const cached = geoCache.get(key);
  if (cached) return cached;

  try {
    const url =
      `${ctx.cfg.photon.url}/reverse?lat=${lat}&lon=${lon}` +
      `&limit=1&radius=0.2`;
    const data = await politeFetch(url);
    const first = (data.features || [])[0];
    const s = first ? toSuggestion(first) : null;
    const out = s
      ? { lat, lon, address: s.address, street: s.street, house: s.house, city: s.city, district: s.district }
      : { lat, lon, address: `${lat.toFixed(5)}, ${lon.toFixed(5)}`, street: '', house: '', city: null, district: null };
    geoCache.put(key, 'photon_reverse', out, 24 * 60 * 60 * 1000);
    return out;
  } catch (e) {
    ctx.log.warn(`Photon reverse fail: ${e.message}`);
    return { lat, lon, address: `${lat.toFixed(5)}, ${lon.toFixed(5)}`, street: '', house: '', city: null, district: null };
  }
}
