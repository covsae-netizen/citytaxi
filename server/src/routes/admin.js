import crypto from 'node:crypto';
import { ctx } from '../ctx.js';
import * as ordersRepo from '../db/repo/orders.js';
import * as driversRepo from '../db/repo/drivers.js';
import * as messagesRepo from '../db/repo/messages.js';
import * as reviewsRepo from '../db/repo/reviews.js';
import * as orderMachine from '../services/orderMachine.js';
import { presenceStats } from '../services/dispatch.js';
import { toDevice } from '../services/events.js';

function authorized(req) {
  const token = req.headers['x-admin-token'] || req.query.token;
  if (!token || !ctx.cfg.adminToken) return false;
  const a = Buffer.from(String(token));
  const b = Buffer.from(String(ctx.cfg.adminToken));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const short = (s) => String(s || '').slice(0, 8);

function driverBrief(d) {
  if (!d) return null;
  return {
    deviceId: d.device_id,
    name: d.name,
    car: [d.car_color, d.car_model].filter(Boolean).join(' '),
    plate: d.plate,
    status: d.status,
    lat: d.lat,
    lon: d.lon,
    phone: d.contact,
    completed: d.completed_count,
    cancelled: d.cancelled_count,
    rating: d.rating_count ? +(5 * ((d.rating_sum + d.rating_count) / (2 * d.rating_count))).toFixed(1) : null,
    bannedUntil: d.banned_until,
    locationAt: d.location_at,
  };
}

function orderRow(r) {
  const d = r.driver_device ? driversRepo.byId(r.driver_device) : null;
  return {
    ...ordersRepo.dto(r),
    passengerShort: short(r.passenger_device),
    passengerContact: r.passenger_contact,
    driver: driverBrief(d),
    ageSec: Math.round((Date.now() - r.created_at) / 1000),
  };
}

export default async function adminRoutes(app) {
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/admin/')) return;
    if (!authorized(req)) {
      return reply.code(401).send({ ok: false, code: 'UNAUTHORIZED', message: 'Нужен токен администратора' });
    }
  });

  app.get('/api/admin/overview', async () => {
    const nowT = Date.now();
    const dayStart = new Date();
    dayStart.setHours(0, 0, 0, 0);
    const since = dayStart.getTime();

    const drivers = driversRepo.listAll();
    const online = drivers.filter((d) => d.status === 'online').length;
    const busy = drivers.filter((d) => d.status === 'busy').length;
    const unstable = drivers.filter((d) => d.status === 'unstable').length;
    const active = ordersRepo.listActive();
    const searching = active.filter((o) => o.status === 'searching').length;

    return {
      ok: true,
      serverNow: nowT,
      city: ctx.cfg.city.name,
      stats: {
        driversOnline: online,
        driversBusy: busy,
        driversUnstable: unstable,
        driversTotal: drivers.length,
        ordersActive: active.length,
        ordersSearching: searching,
        completedToday: ordersRepo.countByStatusSince('completed', since),
        cancelledToday: ordersRepo.countByStatusSince('cancelled', since),
        presence: presenceStats(null),
      },
      activeOrders: active.map(orderRow),
      drivers: drivers.map((d) => ({
        ...driverBrief(d),
        activeOrderId: d.active_order_id,
        lastSeen: d.location_at ? Math.round((nowT - d.location_at) / 1000) : null,
      })),
    };
  });

  app.get('/api/admin/orders', async (req) => {
    const status = String(req.query.status || 'all');
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const offset = Math.max(0, Number(req.query.offset) || 0);

    const statuses =
      status === 'active'
        ? ['searching', 'accepted', 'arrived', 'in_progress']
        : status === 'all'
          ? null
          : [status];

    const rows = ordersRepo.listRecent({ statuses, limit, offset });
    return { ok: true, items: rows.map(orderRow), limit, offset };
  });

  app.get('/api/admin/orders/:id', async (req, reply) => {
    const row = ordersRepo.byId(req.params.id);
    if (!row) return reply.code(404).send({ ok: false, code: 'NOT_FOUND', message: 'Заказ не найден' });

    return {
      ok: true,
      order: orderRow(row),
      events: ordersRepo.eventsFor(row.id, 200).map((e) => ({
        id: e.id,
        type: e.type,
        actor: e.actor,
        actorDevice: short(e.actor_device),
        payload: e.payload ? safeJson(e.payload) : null,
        createdAt: e.created_at,
      })),
      messages: messagesRepo.listByOrder(row.id, 100),
      review: reviewsRepo.byOrder(row.id),
    };
  });

  app.post('/api/admin/orders/:id/cancel', async (req, reply) => {
    const reason = String(req.body?.reason || 'admin_cancel').slice(0, 40);
    const res = orderMachine.cancelBySystem(req.params.id, reason);
    if (!res.ok) return reply.code(409).send(res);
    return res;
  });

  app.post('/api/admin/drivers/:id/offline', async (req, reply) => {
    const d = driversRepo.byId(req.params.id);
    if (!d) return reply.code(404).send({ ok: false, code: 'NOT_FOUND', message: 'Водитель не найден' });

    const active = ordersRepo.activeByDriver(d.device_id);
    if (active) orderMachine.cancelBySystem(active.id, 'admin_offline');

    driversRepo.setStatus(d.device_id, 'offline');
    driversRepo.setActiveOrder(d.device_id, null);
    toDevice(d.device_id, 'driver:status_changed', { status: 'offline', reason: 'admin' });

    return { ok: true, status: 'offline' };
  });

  app.post('/api/admin/drivers/:id/ban', async (req, reply) => {
    const d = driversRepo.byId(req.params.id);
    if (!d) return reply.code(404).send({ ok: false, code: 'NOT_FOUND', message: 'Водитель не найден' });

    const minutes = Math.min(60 * 24 * 30, Math.max(0, Number(req.body?.minutes) || 0));
    const until = minutes > 0 ? Date.now() + minutes * 60 * 1000 : 0;

    const active = ordersRepo.activeByDriver(d.device_id);
    if (active) orderMachine.cancelBySystem(active.id, 'admin_ban');

    const updated = driversRepo.setBanned(d.device_id, until);
    toDevice(d.device_id, 'driver:status_changed', {
      status: 'offline',
      reason: until ? 'banned' : 'unbanned',
      bannedUntil: until || null,
    });

    return { ok: true, bannedUntil: updated?.banned_until || 0 };
  });
}

function safeJson(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}
