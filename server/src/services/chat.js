import * as messagesRepo from '../db/repo/messages.js';
import { toDevice } from './events.js';
import { PRESET_BY_KEY } from '../../../shared/protocol.js';

const CHAT_STATUSES = new Set(['accepted', 'arrived', 'in_progress']);
const COOLDOWN_MS = 1500;
const MAX_MESSAGES = 60;

const lastSent = new Map(); // deviceId -> ts

const ok = (data = {}) => ({ ok: true, data });
const fail = (code, message) => ({ ok: false, code, message });

/** Прячем телефоны и ссылки: переписка должна оставаться в приложении. */
function sanitize(text) {
  return String(text ?? '')
    .replace(/https?:\/\/\S+/gi, '[ссылка скрыта]')
    .replace(/(\+?\d[\d\s()\-]{8,}\d)/g, '[номер скрыт]')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

export function send(order, deviceId, role, input = {}) {
  if (!order) return fail('NOT_FOUND', 'Заказ не найден');
  if (!CHAT_STATUSES.has(order.status)) {
    return fail('INVALID_TRANSITION', 'Чат доступен только во время поездки');
  }

  const isPassenger = order.passenger_device === deviceId;
  const isDriver = order.driver_device === deviceId;
  if (!isPassenger && !isDriver) return fail('FORBIDDEN', 'Это не ваш заказ');
  if (isPassenger && role !== 'passenger') return fail('FORBIDDEN', 'Роль не совпадает');
  if (isDriver && role !== 'driver') return fail('FORBIDDEN', 'Роль не совпадает');

  const nowT = Date.now();
  if (nowT - (lastSent.get(deviceId) || 0) < COOLDOWN_MS) {
    return fail('CHAT_MUTED', 'Сообщения слишком частые');
  }
  if (messagesRepo.countForOrder(order.id) >= MAX_MESSAGES) {
    return fail('CHAT_MUTED', 'Лимит сообщений на заказ исчерпан');
  }

  const kind = input.kind === 'preset' ? 'preset' : 'text';
  let text;
  let presetKey = null;

  if (kind === 'preset') {
    presetKey = String(input.presetKey || '');
    text = PRESET_BY_KEY[presetKey];
    if (!text) return fail('BAD_PAYLOAD', 'Неизвестная быстрая фраза');
  } else {
    text = sanitize(input.text);
    if (!text) return fail('BAD_PAYLOAD', 'Пустое сообщение');
  }

  lastSent.set(deviceId, nowT);
  const senderRole = isPassenger ? 'passenger' : 'driver';
  const { messageId, createdAt } = messagesRepo.insert({
    orderId: order.id,
    senderRole,
    senderDevice: deviceId,
    kind,
    presetKey,
    text,
  });

  const payload = {
    orderId: order.id,
    messageId,
    from: senderRole,
    kind,
    presetKey,
    text,
    createdAt,
  };

  const other = isPassenger ? order.driver_device : order.passenger_device;
  if (other) toDevice(other, 'chat:message', payload);
  toDevice(deviceId, 'chat:message', { ...payload, self: true });

  return ok({ messageId, createdAt });
}
