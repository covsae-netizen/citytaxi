const buckets = new Map(); // key -> { count, resetAt }

/** Лимит запросов на ключ (IP). Возвращает true, если лимит превышен. */
export function hit(key, limit, windowMs) {
  const nowT = Date.now();
  const cur = buckets.get(key);
  if (!cur || cur.resetAt <= nowT) {
    buckets.set(key, { count: 1, resetAt: nowT + windowMs });
    return false;
  }
  cur.count += 1;
  return cur.count > limit;
}

export function prune(nowMs = Date.now()) {
  for (const [k, v] of buckets) {
    if (v.resetAt <= nowMs) buckets.delete(k);
  }
}
