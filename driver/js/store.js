const KEY = 'citytaxi:driver:v1';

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
  } catch {}
  return next;
}

export function deviceId() {
  const s = read();
  if (s.deviceId) return s.deviceId;
  const id =
    (globalThis.crypto && crypto.randomUUID && crypto.randomUUID()) ||
    `drv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  write({ deviceId: id });
  return id;
}

export function profile() {
  const s = read();
  return {
    name: s.name || '',
    contact: s.contact || '',
    contactKind: s.contactKind || 'phone',
    carModel: s.carModel || '',
    carColor: s.carColor || '',
    plate: s.plate || '',
  };
}

export function saveProfile(p) {
  write(p);
}

export function hasProfile(p = profile()) {
  return !!(p.name && p.name.trim() && p.plate && p.plate.trim());
}
