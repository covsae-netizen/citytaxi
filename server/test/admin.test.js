import test from 'node:test';
import assert from 'node:assert/strict';

process.env.ADMIN_TOKEN = 'test-token';

const { loadConfig } = await import('../src/config.js');
const { openDb } = await import('../src/db/index.js');
const { ctx } = await import('../src/ctx.js');
const { buildApp } = await import('../src/app.js');
const devices = await import('../src/db/repo/devices.js');
const drivers = await import('../src/db/repo/drivers.js');
const orders = await import('../src/db/repo/orders.js');
const om = await import('../src/services/orderMachine.js');

ctx.cfg = loadConfig();
ctx.db = openDb(':memory:');

const app = await buildApp();

const P = 'ffffffff-1111-4111-8111-111111111111';
const D = 'eeeeeeee-1111-4111-8111-111111111111';

function makeOrder() {
  devices.ensure(P, 'passenger');
  devices.ensure(D, 'driver');
  drivers.upsertProfile(D, { name: 'Тест', plate: 'А000АА 70', carModel: 'Lada', carColor: 'Серый' });
  drivers.setStatus(D, 'online');
  return orders.insert({
    id: `0${Date.now()}0000-1111-4111-8111-111111111111`,
    shortCode: 'ADM1',
    passengerDevice: P,
    from: { lat: 56.6, lon: 84.88, address: 'ул. Тестовая, 1' },
    to: { lat: 56.61, lon: 84.89, address: 'ул. Тестовая, 2' },
    distanceM: 1000,
    durationS: 240,
    suggestedPrice: 150,
    price: 150,
    createdAt: Date.now(),
    expiresAt: Date.now() + 600000,
  });
}

test('без токена админ-API недоступен', async () => {
  const noToken = await app.inject({ method: 'GET', url: '/api/admin/overview' });
  assert.equal(noToken.statusCode, 401);

  const wrong = await app.inject({
    method: 'GET',
    url: '/api/admin/overview',
    headers: { 'x-admin-token': 'nope' },
  });
  assert.equal(wrong.statusCode, 401);

  const ok = await app.inject({
    method: 'GET',
    url: '/api/admin/overview',
    headers: { 'x-admin-token': 'test-token' },
  });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.json().ok, true);
});

test('админ снимает заказ, обе стороны получают отмену', async () => {
  const row = makeOrder();
  orders.patch(row.id, { status: 'accepted', driver_device: D, accepted_at: Date.now() });
  drivers.setBusy(D, row.id);

  const overview = await app.inject({
    method: 'GET',
    url: '/api/admin/overview',
    headers: { 'x-admin-token': 'test-token' },
  });
  const data = overview.json();
  assert.ok(data.activeOrders.some((o) => o.orderId === row.id));

  const cancel = await app.inject({
    method: 'POST',
    url: `/api/admin/orders/${row.id}/cancel`,
    headers: { 'x-admin-token': 'test-token' },
    payload: { reason: 'admin_cancel' },
  });
  assert.equal(cancel.statusCode, 200);

  const after = orders.byId(row.id);
  assert.equal(after.status, 'cancelled');
  assert.equal(after.cancelled_by, 'system');
  assert.equal(drivers.byId(D).status, 'online');
});

test('бан водителя запрещает приём заказов', async () => {
  const row = makeOrder();

  const ban = await app.inject({
    method: 'POST',
    url: `/api/admin/drivers/${D}/ban`,
    headers: { 'x-admin-token': 'test-token' },
    payload: { minutes: 60 },
  });
  assert.equal(ban.statusCode, 200);
  assert.ok(ban.json().bannedUntil > Date.now());

  const attempt = om.accept(D, row.id);
  assert.equal(attempt.ok, false);
  assert.equal(attempt.code, 'FORBIDDEN');

  await app.inject({
    method: 'POST',
    url: `/api/admin/drivers/${D}/ban`,
    headers: { 'x-admin-token': 'test-token' },
    payload: { minutes: 0 },
  });

  drivers.setStatus(D, 'online');
  assert.equal(om.accept(D, row.id).ok, true);
});

test.after(async () => {
  await app.close();
  ctx.db.close();
});
