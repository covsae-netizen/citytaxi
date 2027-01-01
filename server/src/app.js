import fs from 'node:fs';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { ctx } from './ctx.js';
import healthRoutes from './routes/health.js';
import configRoutes from './routes/config.js';
import geoRoutes from './routes/geo.js';
import statsRoutes from './routes/stats.js';
import adminRoutes from './routes/admin.js';

function staticFor(app, root, prefix, decorateReply = false) {
  if (!fs.existsSync(root)) {
    ctx.log.warn(`Статика не найдена: ${root} (пропускаю ${prefix})`);
    return false;
  }
  app.register(fastifyStatic, {
    root,
    prefix,
    decorateReply,
    index: ['index.html'],
    cacheControl: false,
    setHeaders(res) {
      // html — не кэшировать, ассеты — можно
      res.setHeader('Cache-Control', 'no-cache');
    },
  });
  return true;
}

export async function buildApp() {
  const app = Fastify({
    logger: false,
    trustProxy: true,
    bodyLimit: 256 * 1024,
  });

  // общие модули для браузеров (protocol.js, tariffs.js, geo.js)
  staticFor(app, ctx.cfg.paths.shared, '/shared/');
  staticFor(app, ctx.cfg.paths.driver, '/driver/');
  staticFor(app, ctx.cfg.paths.admin, '/admin/');
  staticFor(app, ctx.cfg.paths.client, '/');

  await app.register(healthRoutes);
  await app.register(configRoutes);
  await app.register(geoRoutes);
  await app.register(statsRoutes);
  await app.register(adminRoutes);

  app.get('/driver', async (req, reply) => reply.redirect('/driver/', 302));

  app.setNotFoundHandler(async (req, reply) => {
    if (req.url.startsWith('/api/')) {
      return reply.code(404).send({ ok: false, code: 'NOT_FOUND', message: 'Нет такого метода' });
    }
    return reply.code(404).send({ ok: false, message: 'Страница не найдена' });
  });

  app.setErrorHandler(async (err, req, reply) => {
    ctx.log.error(`${req.method} ${req.url}: ${err.message}`);
    if (err.statusCode && err.statusCode < 500) {
      return reply.code(err.statusCode).send({ ok: false, code: 'BAD_REQUEST', message: err.message });
    }
    return reply.code(500).send({ ok: false, code: 'INTERNAL', message: 'Ошибка сервера' });
  });

  return app;
}
