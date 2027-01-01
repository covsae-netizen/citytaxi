import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function readJson(file) {
  const full = path.join(ROOT, 'config', file);
  try {
    return JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch (e) {
    throw new Error(`Не удалось прочитать ${full}: ${e.message}`);
  }
}

function validate(cfg) {
  const t = cfg.tariff;
  const must = ['baseFare', 'perKm', 'minimumFare', 'roundTo'];
  for (const k of must) {
    if (!Number.isFinite(t[k])) throw new Error(`tariffs.json: поле ${k} обязательно`);
  }
  if (!t.waiting || !Number.isFinite(t.waiting.freeSec)) throw new Error('tariffs.json: waiting.freeSec');
  if (!t.boost) throw new Error('tariffs.json: boost');
  if (!cfg.city.bbox) throw new Error('city.json: bbox');
  for (const k of ['minLat', 'maxLat', 'minLon', 'maxLon']) {
    if (!Number.isFinite(cfg.city.bbox[k])) throw new Error(`city.json: bbox.${k}`);
  }
  return cfg;
}

function resolveAdminToken(root) {
  if (process.env.ADMIN_TOKEN) return String(process.env.ADMIN_TOKEN);
  const file = path.join(root, 'data', 'admin-token.txt');
  try {
    const saved = fs.readFileSync(file, 'utf8').trim();
    if (saved) return saved;
  } catch {}
  const token = crypto.randomBytes(16).toString('hex');
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, token);
  } catch {}
  return token;
}

export function loadConfig() {
  const tariff = readJson('tariffs.json');
  const city = readJson('city.json');
  const features = readJson('features.json');

  const cfg = {
    root: ROOT,
    adminToken: resolveAdminToken(ROOT),
    port: Number(process.env.PORT || 3000),
    host: process.env.HOST || '0.0.0.0',
    dbPath: path.isAbsolute(process.env.DB_PATH || '')
      ? process.env.DB_PATH
      : path.resolve(ROOT, process.env.DB_PATH || './data/citytaxi.db'),
    logLevel: process.env.LOG_LEVEL || 'info',
    tariff,
    city,
    features,
    osrm: {
      url: (process.env.OSRM_URL || 'https://router.project-osrm.org').replace(/\/+$/, ''),
      timeoutMs: 3500,
    },
    photon: {
      url: (process.env.PHOTON_URL || 'https://photon.komoot.io').replace(/\/+$/, ''),
      timeoutMs: 4000,
      lang: 'ru',
    },
    nominatim: {
      url: (process.env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org').replace(/\/+$/, ''),
      timeoutMs: 6000,
    },
    paths: {
      client: path.join(ROOT, 'client'),
      driver: path.join(ROOT, 'driver'),
      admin: path.join(ROOT, 'admin'),
      shared: path.join(ROOT, 'shared'),
    },
  };
  return validate(cfg);
}
