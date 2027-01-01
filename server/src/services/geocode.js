/** Геокодирование: Nominatim → Photon. Один интерфейс для роутов и заказов. */

import { ctx } from '../ctx.js';
import * as nominatim from './nominatim.js';
import * as photon from './photon.js';

export async function search(query, opts = {}) {
  try {
    const items = await nominatim.search(query, opts);
    if (items.length) return items;
  } catch (e) {
    ctx.log.warn(`Nominatim search: ${e.message}`);
  }
  try {
    return await photon.search(query, opts);
  } catch (e) {
    ctx.log.warn(`Photon search: ${e.message}`);
    return [];
  }
}

export async function reverse(lat, lon) {
  try {
    const place = await nominatim.reverse(lat, lon);
    if (place?.address) return place;
  } catch (e) {
    ctx.log.warn(`Nominatim reverse: ${e.message}`);
  }
  return photon.reverse(lat, lon);
}
