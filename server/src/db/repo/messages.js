import { ctx } from '../../ctx.js';

export function insert({ orderId, senderRole, senderDevice, kind, presetKey = null, text }) {
  const createdAt = Date.now();
  const res = ctx.db
    .prepare(
      `INSERT INTO order_messages (order_id, sender_role, sender_device, kind, preset_key, text, created_at)
       VALUES (?,?,?,?,?,?,?)`,
    )
    .run(orderId, senderRole, senderDevice, kind, presetKey, text, createdAt);
  return { messageId: Number(res.lastInsertRowid), createdAt };
}

export function listByOrder(orderId, limit = 50) {
  const rows = ctx.db
    .prepare(`SELECT * FROM order_messages WHERE order_id = ? ORDER BY id DESC LIMIT ?`)
    .all(orderId, limit)
    .reverse();
  return rows.map(toDto);
}

export function unreadCount(orderId, role) {
  const row = ctx.db
    .prepare(
      `SELECT COUNT(*) AS c FROM order_messages
        WHERE order_id = ? AND sender_role != ? AND read_at IS NULL`,
    )
    .get(orderId, role);
  return row?.c ?? 0;
}

export function markRead(orderId, role) {
  ctx.db
    .prepare(
      `UPDATE order_messages SET read_at = ?
        WHERE order_id = ? AND sender_role != ? AND read_at IS NULL`,
    )
    .run(Date.now(), orderId, role);
}

export function lastMessageId(orderId) {
  const row = ctx.db.prepare('SELECT MAX(id) AS m FROM order_messages WHERE order_id = ?').get(orderId);
  return row?.m ?? 0;
}

export function countForOrder(orderId) {
  const row = ctx.db.prepare('SELECT COUNT(*) AS c FROM order_messages WHERE order_id = ?').get(orderId);
  return row?.c ?? 0;
}

function toDto(r) {
  return {
    messageId: r.id,
    from: r.sender_role,
    kind: r.kind,
    presetKey: r.preset_key,
    text: r.text,
    createdAt: r.created_at,
    readAt: r.read_at,
  };
}
