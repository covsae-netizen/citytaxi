import { ctx } from '../ctx.js';
import { haversine, etaSeconds, approxRoadDistance } from '../../../shared/geo.js';
import * as osrm from './osrm.js';

const MAX_POINTS = 500;

/**
 * Маршрут для заказа: доверяем клиентскому OSRM-ответу (он уже посчитан),
 * иначе спрашиваем OSRM сами, иначе — оценка по прямой.
 * Клиент не может занизить цену: distanceM всё равно ограничивается разумными рамками.
 */
export async function resolveRoute(from, to, clientRoute) {
  if (
    clientRoute &&
    Number.isFinite(clientRoute.distanceM) &&
    Number.isFinite(clientRoute.durationS) &&
    clientRoute.distanceM >= 50 &&
    clientRoute.distanceM <= 80000 &&
    clientRoute.durationS >= 30 &&
    clientRoute.durationS <= 7200
  ) {
    const straight = haversine(from, to);
    // защита от «нарисованного» короткого маршрута
    const distanceM = Math.max(Math.round(clientRoute.distanceM), Math.round(straight));
    return {
      distanceM,
      durationS: Math.round(clientRoute.durationS),
      geometry: Array.isArray(clientRoute.geometry)
        ? clientRoute.geometry.slice(0, MAX_POINTS)
        : null,
      source: 'client',
    };
  }

  const routed = await osrm.route(from, to);
  if (routed) return routed;

  const distanceM = approxRoadDistance(from, to);
  return { distanceM, durationS: etaSeconds(distanceM), geometry: null, source: 'fallback' };
}
