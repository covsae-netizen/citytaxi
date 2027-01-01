/** Простейший LRU с TTL — для ответов OSRM (в памяти, без БД). */
export class LruTtl {
  constructor(max = 500, ttlMs = 60000) {
    this.max = max;
    this.ttlMs = ttlMs;
    this.map = new Map();
  }

  get(key) {
    const hit = this.map.get(key);
    if (!hit) return null;
    if (hit.expires <= Date.now()) {
      this.map.delete(key);
      return null;
    }
    // обновляем порядок
    this.map.delete(key);
    this.map.set(key, hit);
    return hit.value;
  }

  set(key, value, ttlMs = this.ttlMs) {
    this.map.delete(key);
    this.map.set(key, { value, expires: Date.now() + ttlMs });
    while (this.map.size > this.max) {
      const first = this.map.keys().next().value;
      this.map.delete(first);
    }
  }

  clear() {
    this.map.clear();
  }
}
