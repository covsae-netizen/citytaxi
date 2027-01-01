import { ctx } from '../ctx.js';

/** Адресная доставка события на все вкладки/устройства одного device_id. */
export function toDevice(deviceId, event, payload) {
  if (!deviceId || !ctx.io) return;
  ctx.io.to(`device:${deviceId}`).emit(event, payload);
}

/** Лента свободных заказов — всем водителям «на линии». */
export function toFeed(event, payload) {
  if (!ctx.io) return;
  ctx.io.to('role:drivers').emit(event, payload);
}

export function toAll(event, payload) {
  if (!ctx.io) return;
  ctx.io.emit(event, payload);
}
