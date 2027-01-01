import { presenceStats } from '../services/dispatch.js';
import { ctx } from '../ctx.js';

export default async function statsRoutes(app) {
  app.get('/api/stats/presence', async (req) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    const r = Math.min(20000, Math.max(500, Number(req.query.r) || 5000));
    const point = Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
    return {
      ok: true,
      city: ctx.cfg.city.id,
      ...presenceStats(point, r),
      serverNow: Date.now(),
    };
  });
}
