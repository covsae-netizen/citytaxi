import { createLogger } from './lib/log.js';

/** Единый контекст процесса: конфиг, БД и Socket.io ставятся при старте. */
export const ctx = {
  cfg: null,
  db: null,
  io: null,
  log: createLogger(process.env.LOG_LEVEL || 'info'),
  startedAt: Date.now(),
};
