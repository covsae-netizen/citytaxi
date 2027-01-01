/**
 * Сквозная проверка живого сервера: пассажир + водитель через настоящий Socket.io.
 *
 *   npm run smoke                 # против http://127.0.0.1:3000
 *   BASE=https://taxi.example.ru npm run smoke
 *
 * Создаёт реальный заказ (он попадёт в БД), проходит все шаги и проверяет события.
 */

import { randomUUID } from 'node:crypto';
import { io } from 'socket.io-client';

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const P = randomUUID();
const D = randomUUID();

const steps = [];
let failed = 0;

function check(name, ok, extra = '') {
  steps.push({ name, ok, extra });
  console.log(`${ok ? '✔' : '✖'} ${name}${extra ? ` — ${extra}` : ''}`);
  if (!ok) failed += 1;
}

function connect(role) {
  const deviceId = role === 'driver' ? D : P;
  const socket = io(BASE, {
    auth: { deviceId, role },
    transports: ['websocket'],
    reconnection: false,
    timeout: 8000,
  });
  socket.events = [];
  socket.onAny((event, payload) => socket.events.push({ event, payload }));
  return socket;
}

const call = (socket, event, payload = {}) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout: ${event}`)), 8000);
    socket.emit(event, payload, (res) => {
      clearTimeout(timer);
      resolve(res || { ok: false, code: 'NO_ACK' });
    });
  });

const once = (socket, event, ms = 8000) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout события ${event}`)), ms);
    socket.once(event, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const pax = connect('passenger');
  const drv = connect('driver');

  // подписки — до того, как соединение установится: session:state приходит сразу
  const paxState = once(pax, 'session:state');
  const drvState = once(drv, 'session:state');

  await Promise.all([once(pax, 'connect'), once(drv, 'connect')]);
  check('оба клиента подключились', true, `пассажир ${P.slice(0, 8)}, водитель ${D.slice(0, 8)}`);

  await Promise.all([paxState, drvState]);
  check('session:state получен на обоих устройствах', true);

  const prof = await call(drv, 'driver:profile_save', {
    name: 'Smoke',
    plate: 'О001ОО 70',
    carModel: 'Granta',
    carColor: 'Синий',
    contact: '+7 900 000-00-00',
    contactKind: 'phone',
  });
  check('профиль водителя сохранён', prof.ok);

  const online = await call(drv, 'driver:status_set', { status: 'online' });
  check('водитель вышел на линию', online.ok && online.data.status === 'online');

  await call(drv, 'driver:location', { lat: 56.6012, lon: 84.8796, heading: 40, speed: 0 });
  check('GPS отправлен', true);

  const created = await call(pax, 'client:order_create', {
    idempotencyKey: `smoke-${Date.now()}`,
    from: { lat: 56.603, lon: 84.882, address: 'ул. Калинина, 12', entrance: '3 подъезд' },
    to: { lat: 56.612, lon: 84.891, address: 'пр. Коммунистический, 98' },
    comment: 'smoke-тест',
    contact: '+7 900 111-22-33',
    osrmRoute: { distanceM: 4200, durationS: 600 },
  });
  check('заказ создан', created.ok, created.ok ? `${created.data.order.price} ₽` : created.message);
  if (!created.ok) throw new Error('без заказа дальше нельзя');
  const orderId = created.data.orderId;

  const assignedPromise = once(pax, 'order:driver_assigned');
  const feed = await call(drv, 'driver:feed_request', {});
  check('заказ виден в ленте водителя', (feed.data?.items || []).some((o) => o.orderId === orderId));

  const accepted = await call(drv, 'driver:order_accept', { orderId });
  check('водитель принял заказ', accepted.ok);
  const assigned = await assignedPromise;
  check('пассажир получил карточку водителя', !!assigned.driver?.plate, assigned.driver?.plate);

  const second = await call(drv, 'driver:order_accept', { orderId });
  check('повторный приём отклонён', !second.ok, second.code);

  const statusPromise = once(pax, 'order:status');
  const arrived = await call(drv, 'driver:arrived', { orderId });
  check('водитель на месте', arrived.ok && arrived.data.freeWaitingUntil > Date.now());
  const status = await statusPromise;
  check('пассажир узнал о прибытии', status.status === 'arrived');

  const timerEvent = await once(pax, 'order:timer', 4000).catch(() => null);
  check('таймер ожидания приходит', !!timerEvent && typeof timerEvent.freeRemainingSec === 'number');

  const chatMsg = once(pax, 'chat:message', 4000);
  const sent = await call(drv, 'driver:chat_send', { orderId, kind: 'preset', presetKey: 'on_my_way' });
  const msg = await chatMsg.catch(() => null);
  check('чат работает', sent.ok && !!msg?.text, JSON.stringify({ ok: sent.ok, code: sent.code, text: msg?.text }));

  const started = await call(drv, 'driver:start_ride', { orderId });
  check('поездка начата', started.ok);

  const receiptPromise = once(pax, 'order:completed');
  const done = await call(drv, 'driver:complete_ride', { orderId });
  const receipt = await receiptPromise;
  check('поездка завершена', done.ok);
  check('пассажир получил чек', receipt.total > 0, `${receipt.total} ₽`);

  const rated = await call(pax, 'client:rating_submit', { orderId, rating: 1, tags: ['polite'] });
  check('оценка сохранена', rated.ok);

  const again = await call(pax, 'client:rating_submit', { orderId, rating: -1 });
  check('повторная оценка не дублируется', again.ok && again.data?.alreadyRated === true);

  const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  check('сервер здоров', health.ok === true);

  pax.close();
  drv.close();

  console.log(`\nИтог: ${steps.filter((s) => s.ok).length}/${steps.length} проверок пройдено`);
  if (failed) {
    console.error(`Провалено: ${failed}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error('Ошибка smoke-теста:', e.message);
  process.exit(1);
});
