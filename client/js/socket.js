import { deviceId } from './store.js';

/** Одно соединение на вкладку; идентификация — device_id из localStorage. */
export const socket = io({
  auth: { deviceId: deviceId(), role: 'passenger' },
  transports: ['websocket', 'polling'],
  reconnection: true,
  reconnectionDelay: 400,
  reconnectionDelayMax: 5000,
  timeout: 10000,
});

/** Все действия сервера подтверждаются ack'ом — оборачиваем в Promise. */
export function emitAck(event, payload = {}) {
  return new Promise((resolve) => {
    try {
      socket.emit(event, payload, (res) => resolve(res || { ok: false, code: 'NO_ACK', message: 'Нет ответа' }));
    } catch (e) {
      resolve({ ok: false, code: 'SOCKET_ERROR', message: e.message });
    }
  });
}
