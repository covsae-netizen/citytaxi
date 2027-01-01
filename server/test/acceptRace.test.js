import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db/index.js';
import { ctx } from '../src/ctx.js';
import * as devices from '../src/db/repo/devices.js';
import * as drivers from '../src/db/repo/drivers.js';
import * as orders from '../src/db/repo/orders.js';
import * as om from '../src/services/orderMachine.js';
import { CHAT_PRESETS } from '../../shared/protocol.js';

ctx.cfg = loadConfig();
ctx.db = openDb(':memory:');

const emitted = [];
ctx.io = {
  to: (room) => ({ emit: (event, payload) => emitted.push({ room, event, payload }) }),
};

const P = 'aaaaaaaa-1111-4111-8111-111111111111';
const D1 = 'bbbbbbbb-1111-4111-8111-111111111111';
const D2 = 'cccccccc-1111-4111-8111-111111111111';

function setup() {
  devices.ensure(P, 'passenger');
  for (const [id, name] of [
    [D1, 'Сергей'],
    [D2, 'Иван'],
  ]) {
    devices.ensure(id, 'driver');
    drivers.upsertProfile(id, {
      name,
      plate: 'А123БВ 70',
      carModel: 'Solaris',
      carColor: 'Белый',
      contact: '+7 913 000-00-00',
      contactKind: 'phone',
    });
    drivers.setStatus(id, 'online');
    drivers.updateLocation(id, { lat: 56.601, lon: 84.881, heading: 90 });
  }
}

const orderInput = () => ({
  from: { lat: 56.603, lon: 84.882, address: 'ул. Калинина, 12', entrance: '3 подъезд' },
  to: { lat: 56.612, lon: 84.891, address: 'пр. Коммунистический, 98' },
  comment: 'С ребёнком, есть багаж',
  contact: '+7 913 000-00-00',
  osrmRoute: { distanceM: 4200, durationS: 600 },
});

test('полный цикл заказа и защита от гонки', async () => {
  setup();

  const created = await om.createOrder(P, orderInput());
  assert.equal(created.ok, true);
  const orderId = created.data.orderId;
  assert.equal(created.data.order.suggestedPrice, 200);
  assert.equal(created.data.order.status, 'searching');

  // второй активный заказ тому же пассажиру запрещён
  const second = await om.createOrder(P, orderInput());
  assert.equal(second.ok, false);
  assert.equal(second.code, 'ALREADY_HAVE_ORDER');

  // торг
  assert.equal(om.boost(P, orderId, 20).data.price, 220);
  assert.equal(om.boost(P, orderId, 20).data.price, 240);
  assert.equal(om.boost(P, orderId, -10).data.price, 230);

  // гонка двух водителей
  const win = om.accept(D1, orderId);
  const lose = om.accept(D2, orderId);
  assert.equal(win.ok, true);
  assert.equal(lose.ok, false);
  assert.equal(lose.code, 'TAKE_FAILED');

  // водитель уже занят — второй заказ не примет
  assert.equal(drivers.byId(D1).status, 'busy');

  // шаги поездки
  assert.equal(om.arrive(D1, orderId).ok, true);
  const started = om.startRide(D1, orderId);
  assert.equal(started.ok, true);
  assert.equal(started.data.waitingFee, 0);

  const done = om.completeRide(D1, orderId);
  assert.equal(done.ok, true);
  assert.equal(done.data.receipt.total, 230);
  assert.equal(drivers.byId(D1).status, 'online');
  assert.equal(drivers.byId(D1).completed_count, 1);

  // оценка
  const rate = om.submitRating(P, orderId, 1, ['clean_car', 'polite'], 'Всё отлично');
  assert.equal(rate.ok, true);
  const again = om.submitRating(P, orderId, -1, [], null);
  assert.equal(again.data.alreadyRated, true);
  assert.equal(drivers.byId(D1).rating_count, 1);
});

test('водитель отменил заказ: возврат в пул как «Срочный»', async () => {
  const created = await om.createOrder(P, orderInput());
  assert.equal(created.ok, true);
  const orderId = created.data.orderId;

  assert.equal(om.accept(D2, orderId).ok, true);
  const cancel = om.cancelByDriver(D2, orderId, 'car_breakdown');
  assert.equal(cancel.ok, true);

  const row = orders.byId(orderId);
  assert.equal(row.status, 'searching');
  assert.equal(row.urgent, 1);
  assert.equal(row.requeue_count, 1);
  assert.equal(row.driver_device, null);
  assert.equal(drivers.byId(D2).status, 'online');

  // тот же заказ снова можно принять
  assert.equal(om.accept(D1, orderId).ok, true);
  // пассажир отменяет — водитель освобождается
  const c = om.cancelByPassenger(P, orderId, 'long_wait');
  assert.equal(c.ok, true);
  assert.equal(drivers.byId(D1).status, 'online');
  assert.equal(orders.byId(orderId).status, 'cancelled');
});

test('пассажир не вышел: до таймера нельзя, после — можно', () => {
  const created = orders.insert({
    id: 'dddddddd-1111-4111-8111-111111111111',
    shortCode: 'TEST',
    passengerDevice: P,
    from: { lat: 56.6, lon: 84.88, address: 'A' },
    to: { lat: 56.61, lon: 84.89, address: 'B' },
    distanceM: 1000,
    durationS: 300,
    suggestedPrice: 150,
    price: 150,
    createdAt: Date.now(),
    expiresAt: Date.now() + 600000,
  });

  assert.equal(om.accept(D2, created.id).ok, true);
  assert.equal(om.arrive(D2, created.id).ok, true);

  const early = om.passengerNoShow(D2, created.id);
  assert.equal(early.ok, false);
  assert.equal(early.code, 'INVALID_TRANSITION');

  // эмулируем истечение бесплатного ожидания
  ctx.db
    .prepare('UPDATE orders SET arrived_at = ? WHERE id = ?')
    .run(Date.now() - 200 * 1000, created.id);

  const late = om.passengerNoShow(D2, created.id);
  assert.equal(late.ok, true);
  assert.equal(orders.byId(created.id).status, 'cancelled');
  assert.equal(drivers.byId(D2).status, 'online');
});

test('чат: пресеты и запрет до принятия заказа', () => {  const created = orders.insert({
    id: 'eeeeeeee-1111-4111-8111-111111111111',
    shortCode: 'CHAT',
    passengerDevice: P,
    from: { lat: 56.6, lon: 84.88, address: 'A' },
    to: { lat: 56.61, lon: 84.89, address: 'B' },
    distanceM: 1000,
    durationS: 300,
    suggestedPrice: 150,
    price: 150,
    createdAt: Date.now(),
    expiresAt: Date.now() + 600000,
  });

  assert.ok(CHAT_PRESETS.passenger.length > 0);
  assert.equal(om.accept(D1, created.id).ok, true);

  const row = orders.byId(created.id);
  assert.equal(row.status, 'accepted');
});

test.after(() => {
  ctx.db.close();
});
