import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { calcSuggested, calcWaitingFee, clampBoost, calcTotal } from '../../shared/tariffs.js';

const tariff = JSON.parse(fs.readFileSync(new URL('../../config/tariffs.json', import.meta.url), 'utf8'));

test('цена по маршруту: подача + км, округление вверх до 10 ₽', () => {
  // 4210 м, 640 с: 90 + 4.21*25 = 195.25 -> 200
  assert.equal(calcSuggested({ distanceM: 4210, durationS: 640 }, tariff), 200);
  // 1200 м: 90 + 30 = 120 -> минимум 150
  assert.equal(calcSuggested({ distanceM: 1200, durationS: 200 }, tariff), 150);
  // 800 м: 90 + 20 = 110 -> 150
  assert.equal(calcSuggested({ distanceM: 800, durationS: 150 }, tariff), 150);
});

test('ожидание: 3 минуты бесплатно, далее 5 ₽ за начатую минуту', () => {
  assert.equal(calcWaitingFee(0, tariff), 0);
  assert.equal(calcWaitingFee(180, tariff), 0);
  assert.equal(calcWaitingFee(181, tariff), 5);
  assert.equal(calcWaitingFee(300, tariff), 10);
  assert.equal(calcWaitingFee(301, tariff), 15);
  assert.equal(calcWaitingFee(361, tariff), 20);
});

test('boost: шаг +20, максимум 400, не ниже suggested − 50', () => {
  assert.equal(clampBoost(0, 20, tariff), 20);
  assert.equal(clampBoost(20, 20, tariff), 40);
  assert.equal(clampBoost(0, -10, tariff), -10);
  assert.equal(clampBoost(-50, -10, tariff), -50);
  assert.equal(clampBoost(400, 20, tariff), 400);
});

test('итог чека: поездка + ожидание + штраф', () => {
  assert.equal(calcTotal({ price: 230, waitingFee: 10 }), 240);
  assert.equal(calcTotal({ price: 230, waitingFee: 0, cancelFee: 100 }), 330);
});
