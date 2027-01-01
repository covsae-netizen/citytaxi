import { ctx } from '../ctx.js';
import { presenceStats } from '../services/dispatch.js';
import * as ordersRepo from '../db/repo/orders.js';

export default async function healthRoutes(app) {
  const health = async () => {
    let dbOk = false;
    try {
      ctx.db.prepare('SELECT 1').get();
      dbOk = true;
    } catch {
      dbOk = false;
    }
    const stats = presenceStats(null);
    return {
      ok: dbOk,
      uptimeSec: Math.round((Date.now() - ctx.startedAt) / 1000),
      db: dbOk ? 'ok' : 'fail',
      driversOnline: stats.driversOnline,
      driversFree: stats.driversFree,
      ordersSearching: ordersRepo.listByStatus('searching').length,
      ordersActive:
        ordersRepo.listByStatus('accepted').length +
        ordersRepo.listByStatus('arrived').length +
        ordersRepo.listByStatus('in_progress').length,
      ts: Date.now(),
    };
  };

  app.get('/api/health', health);
  // алиас для PaaS-проверок (Render/Northflank/alwaysdata ждут /health)
  app.get('/health', health);

  app.get('/api/version', async () => ({
    name: 'citytaxi',
    version: '0.1.0',
    tariffVersion: ctx.cfg.tariff.version,
    city: ctx.cfg.city.id,
  }));
}
