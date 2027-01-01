import * as ordersRepo from '../db/repo/orders.js';
import * as orderMachine from '../services/orderMachine.js';
import * as chat from '../services/chat.js';
import { passengerState, orderForPassenger } from '../services/session.js';
import { on, ok, fail, str } from './guard.js';

export function bindClientHandlers(socket, deviceId) {
  on(socket, 'session:hello', () => ok(passengerState(deviceId)));

  on(socket, 'client:order_create', (p) => orderMachine.createOrder(deviceId, p));

  on(socket, 'client:order_boost', (p) => orderMachine.boost(deviceId, p.orderId, p.delta));

  on(socket, 'client:order_cancel', (p) =>
    orderMachine.cancelByPassenger(deviceId, p.orderId, str(p.reason, 40) || 'changed_plans'),
  );

  on(socket, 'client:order_contact', (p) => {
    const order = ordersRepo.byId(p.orderId);
    if (!order) return fail('NOT_FOUND', 'Заказ не найден');
    if (order.passenger_device !== deviceId) return fail('FORBIDDEN', 'Это не ваш заказ');
    if (order.status !== 'searching') return fail('INVALID_TRANSITION', 'Контакты уже переданы водителю');
    const contact = str(p.contact, 60);
    const contactKind = ['phone', 'telegram', 'other'].includes(p.contactKind) ? p.contactKind : 'phone';
    ordersRepo.patch(order.id, { passenger_contact: contact || null, passenger_contact_kind: contactKind });
    return ok({ contact, contactKind });
  });

  on(socket, 'client:chat_send', (p) => {
    const order = ordersRepo.byId(p.orderId);
    return chat.send(order, deviceId, 'passenger', p);
  });

  on(socket, 'client:rating_submit', (p) =>
    orderMachine.submitRating(deviceId, p.orderId, p.rating, p.tags, p.comment),
  );

  on(socket, 'client:order_resync', (p) => {
    const order = ordersRepo.byId(p.orderId);
    if (!order) return fail('NOT_FOUND', 'Заказ не найден');
    if (order.passenger_device !== deviceId) return fail('FORBIDDEN', 'Это не ваш заказ');
    return ok({ order: orderForPassenger(order) });
  });

  on(socket, 'client:ping', (p) => ok({ t: p.t ?? null, serverNow: Date.now() }));
}
