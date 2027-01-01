import * as ordersRepo from '../db/repo/orders.js';
import * as driversRepo from '../db/repo/drivers.js';
import * as orderMachine from '../services/orderMachine.js';
import * as chat from '../services/chat.js';
import { onLocation } from '../services/presence.js';
import { hideOrder, listFeedFor } from '../services/dispatch.js';
import { driverState, orderForDriver } from '../services/session.js';
import { on, ok, fail, str } from './guard.js';

export function bindDriverHandlers(socket, deviceId) {
  const joinFeed = () => {
    if (!socket.rooms.has('role:drivers')) socket.join('role:drivers');
  };
  const leaveFeed = () => socket.leave('role:drivers');

  on(socket, 'session:hello', () => ok(driverState(deviceId)));

  on(socket, 'driver:profile_save', (p) => {
    const name = str(p.name, 40);
    const plate = str(p.plate, 16);
    if (!name) return fail('BAD_PAYLOAD', 'Укажите имя');
    if (!plate) return fail('BAD_PAYLOAD', 'Укажите госномер');

    const d = driversRepo.upsertProfile(deviceId, {
      name,
      plate,
      carModel: str(p.carModel, 40),
      carColor: str(p.carColor, 24),
      contact: str(p.contact, 60),
      contactKind: ['phone', 'telegram', 'other'].includes(p.contactKind) ? p.contactKind : 'phone',
    });

    return ok({ profile: driversRepo.publicCard(d) });
  });

  on(socket, 'driver:status_set', (p) => {
    const wanted = p.status === 'online' ? 'online' : 'offline';

    if (wanted === 'offline') {
      const active = ordersRepo.activeByDriver(deviceId);
      if (active) return fail('INVALID_TRANSITION', 'Сначала завершите текущий заказ');
      driversRepo.setStatus(deviceId, 'offline');
      leaveFeed();
      return ok({ status: 'offline', feedSize: 0 });
    }

    const d = driversRepo.byId(deviceId);
    if (driversRepo.isBanned(d)) return fail('FORBIDDEN', 'Доступ приостановлен администратором');
    if (!driversRepo.hasProfile(d)) return fail('NO_PROFILE', 'Заполните данные автомобиля');
    driversRepo.setStatus(deviceId, 'online');
    joinFeed();

    const items = listFeedFor(deviceId);
    socket.emit('feed:snapshot', { items, serverNow: Date.now() });
    return ok({ status: 'online', feedSize: items.length });
  });

  on(socket, 'driver:location', (p) => {
    onLocation(deviceId, p);
    return ok();
  });

  on(socket, 'driver:order_accept', (p) => {
    const res = orderMachine.accept(deviceId, p.orderId);
    if (res.ok) leaveFeed();
    return res;
  });

  on(socket, 'driver:order_hide', (p) => {
    if (!p.orderId) return fail('BAD_PAYLOAD', 'orderId обязателен');
    hideOrder(deviceId, p.orderId, Number(p.seconds) || 120);
    return ok();
  });

  on(socket, 'driver:arrived', (p) => orderMachine.arrive(deviceId, p.orderId));

  on(socket, 'driver:start_ride', (p) => orderMachine.startRide(deviceId, p.orderId));

  on(socket, 'driver:complete_ride', (p) => {
    const res = orderMachine.completeRide(deviceId, p.orderId);
    if (res.ok) joinFeed();
    return res;
  });

  on(socket, 'driver:order_cancel', (p) => {
    const res = orderMachine.cancelByDriver(deviceId, p.orderId, str(p.reason, 40) || 'other');
    if (res.ok) joinFeed();
    return res;
  });

  on(socket, 'driver:passenger_no_show', (p) => {
    const res = orderMachine.passengerNoShow(deviceId, p.orderId);
    if (res.ok) joinFeed();
    return res;
  });

  on(socket, 'driver:chat_send', (p) => {
    const order = ordersRepo.byId(p.orderId);
    return chat.send(order, deviceId, 'driver', p);
  });

  on(socket, 'driver:order_resync', (p) => {
    const order = ordersRepo.byId(p.orderId);
    if (!order) return fail('NOT_FOUND', 'Заказ не найден');
    if (order.driver_device !== deviceId) return fail('FORBIDDEN', 'Это не ваш заказ');
    return ok({ order: orderForDriver(order) });
  });

  on(socket, 'driver:feed_request', () => {
    const items = listFeedFor(deviceId);
    return ok({ items, serverNow: Date.now() });
  });
}
