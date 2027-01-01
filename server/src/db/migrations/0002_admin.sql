-- 0002: админка — бан водителей и индекс для истории
ALTER TABLE drivers ADD COLUMN banned_until INTEGER;

CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_drivers_ban ON drivers(banned_until);
