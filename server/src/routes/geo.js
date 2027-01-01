import * as geocode from '../services/geocode.js';
import * as osrm from '../services/osrm.js';
import { resolveRoute } from '../services/geo.js';
import { hit } from '../lib/rateLimit.js';
import { ctx } from '../ctx.js';

const LIMIT = 30;
const WINDOW_MS = 60 * 1000;

function guard(req, reply) {
  const key = `geo:${req.ip}`;
  if (hit(key, LIMIT, WINDOW_MS)) {
    reply.code(429).send({ ok: false, code: 'RATE_LIMITED', message: 'Слишком много запросов' });
    return false;
  }
  return true;
}

export default async function geoRoutes(app) {
  app.get('/api/geo/search', async (req, reply) => {
    if (!guard(req, reply)) return reply;
    const q = String(req.query.q || '');
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    const limit = Math.min(10, Math.max(1, Number(req.query.limit) || 8));
    const items = await geocode.search(q, { lat, lon, limit });
    reply.header('Cache-Control', 'private, max-age=300');
    return { ok: true, items };
  });

  app.get('/api/geo/reverse', async (req, reply) => {
    if (!guard(req, reply)) return reply;
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      return reply.code(400).send({ ok: false, code: 'BAD_PAYLOAD', message: 'lat/lon обязательны' });
    }
    const place = await geocode.reverse(lat, lon);
    reply.header('Cache-Control', 'private, max-age=120');
    return { ok: true, place };
  });

  /**
   * Частые адреса города — по фактическим заказам.
   * Служит подсказкой до ввода и не заменяет поиск.
   */
  app.get('/api/geo/popular', async (req, reply) => {
    if (!guard(req, reply)) return reply;
    const limit = Math.min(10, Math.max(1, Number(req.query.limit) || 6));
    const rows = ctx.db
      .prepare(
        `SELECT address, lat, lon, COUNT(*) AS count FROM (
           SELECT from_address AS address, from_lat AS lat, from_lon AS lon FROM orders
           UNION ALL
           SELECT to_address, to_lat, to_lon FROM orders
         )
         GROUP BY address
         ORDER BY count DESC
         LIMIT ?`,
      )
      .all(limit);
    reply.header('Cache-Control', 'private, max-age=120');
    return { ok: true, items: rows };
  });

  app.post('/api/geo/route', async (req, reply) => {    if (!guard(req, reply)) return reply;
    const { from, to } = req.body || {};
    if (
      !from || !to ||
      !Number.isFinite(Number(from.lat)) || !Number.isFinite(Number(from.lon)) ||
      !Number.isFinite(Number(to.lat)) || !Number.isFinite(Number(to.lon))
    ) {
      return reply.code(400).send({ ok: false, code: 'BAD_PAYLOAD', message: 'Нужны координаты from и to' });
    }
    const a = { lat: Number(from.lat), lon: Number(from.lon) };
    const b = { lat: Number(to.lat), lon: Number(to.lon) };
    const route = (await osrm.route(a, b)) || (await resolveRoute(a, b, null));
    return { ok: true, route };
  });
}
