PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  device_id    TEXT PRIMARY KEY,
  role         TEXT NOT NULL CHECK (role IN ('passenger','driver')),
  created_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  last_ip      TEXT,
  app_version  TEXT
);
CREATE INDEX IF NOT EXISTS idx_devices_seen ON devices(last_seen_at);

CREATE TABLE IF NOT EXISTS drivers (
  device_id       TEXT PRIMARY KEY REFERENCES devices(device_id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  car_model       TEXT NOT NULL DEFAULT '',
  car_color       TEXT NOT NULL DEFAULT '',
  plate           TEXT NOT NULL DEFAULT '',
  contact         TEXT NOT NULL DEFAULT '',
  contact_kind    TEXT NOT NULL DEFAULT 'phone'
                  CHECK (contact_kind IN ('phone','telegram','other')),

  status          TEXT NOT NULL DEFAULT 'offline'
                  CHECK (status IN ('offline','online','unstable','busy')),

  lat             REAL,
  lon             REAL,
  heading         REAL CHECK (heading IS NULL OR (heading >= 0 AND heading < 360)),
  speed           REAL,
  accuracy        REAL,
  location_at     INTEGER,
  unstable_since  INTEGER,

  active_order_id TEXT,   -- денормализованный указатель; истина — в orders

  rating_sum      INTEGER NOT NULL DEFAULT 0,
  rating_count    INTEGER NOT NULL DEFAULT 0,
  completed_count INTEGER NOT NULL DEFAULT 0,
  cancelled_count INTEGER NOT NULL DEFAULT 0,

  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_drivers_status ON drivers(status, location_at);
CREATE INDEX IF NOT EXISTS idx_drivers_active ON drivers(active_order_id);

CREATE TABLE IF NOT EXISTS orders (
  id                     TEXT PRIMARY KEY,
  short_code             TEXT NOT NULL,
  version                INTEGER NOT NULL DEFAULT 1,

  passenger_device       TEXT NOT NULL REFERENCES devices(device_id),
  passenger_contact      TEXT,
  passenger_contact_kind TEXT CHECK (passenger_contact_kind IN ('phone','telegram','other')),
  driver_device          TEXT REFERENCES drivers(device_id),

  status                 TEXT NOT NULL CHECK (status IN
                         ('searching','accepted','arrived','in_progress','completed','cancelled')),
  urgent                 INTEGER NOT NULL DEFAULT 0 CHECK (urgent IN (0,1)),
  requeue_count          INTEGER NOT NULL DEFAULT 0,

  from_lat               REAL NOT NULL CHECK (from_lat BETWEEN -90 AND 90),
  from_lon               REAL NOT NULL CHECK (from_lon BETWEEN -180 AND 180),
  from_address           TEXT NOT NULL,
  from_entrance          TEXT,

  to_lat                 REAL NOT NULL CHECK (to_lat BETWEEN -90 AND 90),
  to_lon                 REAL NOT NULL CHECK (to_lon BETWEEN -180 AND 180),
  to_address             TEXT NOT NULL,
  to_entrance            TEXT,

  route_distance_m       INTEGER,
  route_duration_s       INTEGER,
  route_geometry         TEXT,

  comment                TEXT,

  suggested_price        INTEGER NOT NULL,
  price                  INTEGER NOT NULL,
  boost_total            INTEGER NOT NULL DEFAULT 0,
  waiting_fee            INTEGER NOT NULL DEFAULT 0,
  waiting_seconds        INTEGER NOT NULL DEFAULT 0,
  total_price            INTEGER,

  cancel_reason          TEXT,
  cancelled_by           TEXT CHECK (cancelled_by IN ('passenger','driver','system')),
  cancel_fee             INTEGER NOT NULL DEFAULT 0,

  driver_distance_m      INTEGER,
  driver_eta_s           INTEGER,

  created_at             INTEGER NOT NULL,
  expires_at             INTEGER,
  accepted_at            INTEGER,
  arrived_at             INTEGER,
  started_at             INTEGER,
  completed_at           INTEGER,
  cancelled_at           INTEGER
);

CREATE INDEX IF NOT EXISTS idx_orders_status    ON orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_passenger ON orders(passenger_device, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_driver    ON orders(driver_device, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_short     ON orders(short_code);

CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_active_driver
  ON orders(driver_device)
  WHERE driver_device IS NOT NULL
    AND status IN ('accepted','arrived','in_progress');

CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_active_passenger
  ON orders(passenger_device)
  WHERE status IN ('searching','accepted','arrived','in_progress');

CREATE TABLE IF NOT EXISTS order_messages (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id      TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  sender_role   TEXT NOT NULL CHECK (sender_role IN ('passenger','driver','system')),
  sender_device TEXT,
  kind          TEXT NOT NULL CHECK (kind IN ('preset','text','system')),
  preset_key    TEXT,
  text          TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  read_at       INTEGER
);
CREATE INDEX IF NOT EXISTS idx_messages_order ON order_messages(order_id, id);

CREATE TABLE IF NOT EXISTS reviews (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id         TEXT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  driver_device    TEXT NOT NULL REFERENCES drivers(device_id),
  passenger_device TEXT NOT NULL,
  rating           INTEGER NOT NULL CHECK (rating IN (-1,1)),
  tags             TEXT,
  comment          TEXT,
  created_at       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reviews_driver ON reviews(driver_device, created_at DESC);

CREATE TABLE IF NOT EXISTS order_events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id     TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  type         TEXT NOT NULL,
  actor        TEXT NOT NULL,
  actor_device TEXT,
  payload      TEXT,
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_order ON order_events(order_id, id);

CREATE TABLE IF NOT EXISTS geo_cache (
  key        TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('photon_search','photon_reverse','osrm_route')),
  payload    TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  hits       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_geo_cache_exp ON geo_cache(expires_at);
