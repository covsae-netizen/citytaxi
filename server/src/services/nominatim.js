/** Nominatim (OSM): заметно лучше Photon на русских адресах и номерах домов.
 *  Правила: не чаще 1 запроса в секунду, свой User-Agent, кэш. */

import { ctx } from '../ctx.js';
import * as geoCache from '../db/repo/geoCache.js';
import { haversine } from '../../../shared/geo.js';

const UA = 'CityTaxi/0.1 (noncommercial city taxi service, Seversk RU)';
let lastCall = 0;

async function polite(url) {
  const wait = Math.max(0, 1200 - (Date.now() - lastCall));
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();

  const res = await fetch(url, {
    signal: AbortSignal.timeout(ctx.cfg.nominatim?.timeoutMs || 6000),
    headers: { 'User-Agent': UA, 'Accept-Language': 'ru', Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`nominatim ${res.status}`);
  return res.json();
}

function toItem(raw) {
  const a = raw.address || {};
  const street = a.road || a.pedestrian || a.footway || a.residential || '';
  const house = a.house_number || '';
  const label = [street, house].filter(Boolean).join(', ');
  const address = label || raw.display_name?.split(',').slice(0, 2).join(', ').trim() || raw.name || 'Точка на карте';
  return {
    lat: Number(raw.lat),
    lon: Number(raw.lon),
    address,
    street,
    house,
    city: a.city || a.town || a.village || null,
    district: a.city_district || a.suburb || a.neighbourhood || null,
    name: raw.name || null,
    osmId: raw.osm_id ?? null,
    osmType: raw.osm_type ?? null,
    importance: raw.importance ?? 0,
  };
}

export async function search(query, { lat, lon, limit = 8 } = {}) {
  const q = String(query || '').trim();
  if (q.length < 3) return [];

  const anchor = {
    lat: Number.isFinite(lat) ? lat : ctx.cfg.city.center.lat,
    lon: Number.isFinite(lon) ? lon : ctx.cfg.city.center.lon,
  };
  const key = `n:s:${q.toLowerCase()}:${anchor.lat.toFixed(2)}`;
  const cached = geoCache.get(key);
  if (cached) return cached;

  const b = ctx.cfg.city.bbox;
  const url =
    `${ctx.cfg.nominatim.url}/search?format=jsonv2&addressdetails=1&limit=20&accept-language=ru` +
    `&q=${encodeURIComponent(q)}` +
    `&viewbox=${b.minLon},${b.maxLat},${b.maxLon},${b.minLat}&bounded=1`;

  const data = await polite(url);
  if (!Array.isArray(data)) return [];

  const items = data
    .map(toItem)
    .filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lon))
    .map((x) => ({ ...x, distanceM: Math.round(haversine(anchor, x)) }));

  // сначала адреса с номером дома, потом ближайшие
  items.sort((x, y) => Number(!!y.house) - Number(!!x.house) || x.distanceM - y.distanceM);

  const out = items.slice(0, limit);
  geoCache.put(key, 'photon_search', out, 60 * 60 * 1000);
  return out;
}

export async function reverse(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const key = `n:r:${lat.toFixed(5)}:${lon.toFixed(5)}`;
  const cached = geoCache.get(key);
  if (cached) return cached;

  const url = `${ctx.cfg.nominatim.url}/reverse?format=jsonv2&addressdetails=1&zoom=18&accept-language=ru&lat=${lat}&lon=${lon}`;
  const raw = await polite(url);
  const item = toItem({ ...raw, lat, lon });
  const out = {
    lat,
    lon,
    address: item.address,
    street: item.street,
    house: item.house,
    city: item.city,
    district: item.district,
  };
  geoCache.put(key, 'photon_reverse', out, 24 * 60 * 60 * 1000);
  return out;
}
