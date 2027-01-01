import { ctx } from '../../ctx.js';

/**
 * Сохранение оценки. Повторная оценка того же заказа игнорируется
 * (UNIQUE order_id) — статистика водителя не задваивается.
 */
export const addReview = (input) => {
  const { orderId, driverDevice, passengerDevice, rating, tags = [], comment = null } = input;
  const run = ctx.db.transaction(() => {
    const res = ctx.db
      .prepare(
        `INSERT OR IGNORE INTO reviews
           (order_id, driver_device, passenger_device, rating, tags, comment, created_at)
         VALUES (?,?,?,?,?,?,?)`,
      )
      .run(orderId, driverDevice, passengerDevice, rating, JSON.stringify(tags), comment, Date.now());
    if (res.changes === 0) return { inserted: false };
    ctx.db
      .prepare(
        `UPDATE drivers SET rating_sum = rating_sum + ?, rating_count = rating_count + 1
          WHERE device_id = ?`,
      )
      .run(rating, driverDevice);
    return { inserted: true };
  });
  return run();
};

export function byOrder(orderId) {
  const row = ctx.db.prepare('SELECT * FROM reviews WHERE order_id = ?').get(orderId);
  if (!row) return null;
  return {
    orderId: row.order_id,
    driverDevice: row.driver_device,
    rating: row.rating,
    tags: safeParse(row.tags),
    comment: row.comment,
    createdAt: row.created_at,
  };
}

function safeParse(raw) {
  try {
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}
