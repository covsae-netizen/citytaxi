const KEY = 'citytaxi:passenger:v1';

function read() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') || {};
  } catch {
    return {};
  }
}

function write(patch) {
  const next = { ...read(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* приватный режим — работаем без сохранения */
  }
  return next;
}

export function deviceId() {
  const s = read();
  if (s.deviceId) return s.deviceId;
  const id =
    (globalThis.crypto && crypto.randomUUID && crypto.randomUUID()) ||
    `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  write({ deviceId: id });
  return id;
}

export function prefs() {
  const s = read();
  return {
    contact: s.contact || '',
    contactKind: s.contactKind || 'phone',
    comment: s.comment || '',
    entranceFrom: s.entranceFrom || '',
    addresses: Array.isArray(s.addresses) ? s.addresses : [],
  };
}

export function savePrefs(p) {
  write(p);
}

/** Мои адреса: частота + свежесть, максимум 10. */
export function rememberAddress(point) {
  if (!point || !point.address) return;
  const list = prefs().addresses.filter((a) => a.address !== point.address);
  const existing = prefs().addresses.find((a) => a.address === point.address);
  list.unshift({
    address: point.address,
    lat: point.lat,
    lon: point.lon,
    count: (existing?.count || 0) + 1,
    at: Date.now(),
  });
  const sorted = list
    .sort((a, b) => b.count - a.count || b.at - a.at)
    .slice(0, 10);
  write({ addresses: sorted });
}

export function myAddresses() {
  return prefs().addresses;
}
