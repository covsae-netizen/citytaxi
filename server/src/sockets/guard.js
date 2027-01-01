import { ctx } from '../ctx.js';

const WINDOW_MS = 5000;
const LIMIT = 12;

/** Простой скользящий лимит на соединение. */
export function rateLimited(socket) {
  const nowT = Date.now();
  const hits = (socket.data.hits || []).filter((t) => nowT - t < WINDOW_MS);
  socket.data.hits = hits;
  if (hits.length >= LIMIT) return true;
  hits.push(nowT);
  return false;
}

/**
 * Обёртка для всех client→server событий:
 * валидация payload, лимит, единый формат ack, перехват исключений.
 */
export function on(socket, event, handler) {
  socket.on(event, async (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    try {
      if (rateLimited(socket)) {
        return reply({ ok: false, code: 'RATE_LIMITED', message: 'Слишком часто, подождите секунду' });
      }
      const data = payload && typeof payload === 'object' ? payload : {};
      const result = await handler(data, socket);
      reply(result ?? { ok: true });
    } catch (e) {
      ctx.log.error(`${event}: ${e.message}`, e);
      reply({ ok: false, code: 'INTERNAL', message: 'Внутренняя ошибка сервера' });
    }
  });
}

export const ok = (data = {}) => ({ ok: true, data });
export const fail = (code, message, details) =>
  ({ ok: false, code, message, ...(details ? { details } : {}) });

export function str(value, max) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
