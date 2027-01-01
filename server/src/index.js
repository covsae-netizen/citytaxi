import { Server } from 'socket.io';
import { loadConfig } from './config.js';
import { createLogger } from './lib/log.js';
import { openDb } from './db/index.js';
import { ctx } from './ctx.js';
import { buildApp } from './app.js';
import { initSockets } from './sockets/index.js';
import { startSweeper, stopSweeper } from './services/timers.js';

async function main() {
  const cfg = loadConfig();

  // PaaS (alwaysdata, Render, Northflank) обычно передают порт аргументом или в PORT
  const argPort = process.argv.find((a) => a.startsWith('--port='));
  if (argPort) cfg.port = Number(argPort.split('=')[1]) || cfg.port;

  ctx.cfg = cfg;
  ctx.log = createLogger(cfg.logLevel);

  ctx.db = openDb(cfg.dbPath);
  ctx.log.info(`SQLite: ${cfg.dbPath}`);

  const app = await buildApp();

  await app.listen({ port: cfg.port, host: cfg.host });
  ctx.log.info(`Сервер: http://${cfg.host}:${cfg.port}/  (пассажир)`);
  ctx.log.info(`Водитель: http://${cfg.host}:${cfg.port}/driver/`);
  ctx.log.info(`Админка:  http://${cfg.host}:${cfg.port}/admin/  (токен: ${cfg.adminToken})`);
  ctx.log.info(`Тариф: ${cfg.tariff.baseFare} ₽ + ${cfg.tariff.perKm} ₽/км, ожидание ${cfg.tariff.waiting.freeSec} c + ${cfg.tariff.waiting.perMin} ₽/мин`);

  const io = new Server(app.server, {
    cors: { origin: '*', methods: ['GET', 'POST'] },
    pingInterval: 20000,
    pingTimeout: 15000,
    maxHttpBufferSize: 1e6,
    transports: ['websocket', 'polling'],
  });
  initSockets(io);
  startSweeper();

  const shutdown = async (signal) => {
    ctx.log.info(`${signal}: останавливаюсь…`);
    try {
      stopSweeper();
      io.close();
      await app.close();
      ctx.db.close();
    } catch (e) {
      ctx.log.error(`shutdown: ${e.message}`);
    } finally {
      process.exit(0);
    }
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (e) => ctx.log.error('unhandledRejection', e));
  process.on('uncaughtException', (e) => ctx.log.error('uncaughtException', e));
}

main().catch((e) => {
  console.error('Не удалось запустить сервер:', e);
  process.exit(1);
});
