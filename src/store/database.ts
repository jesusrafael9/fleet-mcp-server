import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import type { Database } from 'better-sqlite3';

/**
 * Version of the fleet tables below. They hold derived data, so a database
 * created by an older version is not migrated: its fleet tables are dropped,
 * recreated empty, and `npm run seed` fills them again.
 */
const FLEET_SCHEMA_VERSION = 2;

const FLEET_TABLES = [
  'temperature_alerts',
  'temperature_readings',
  'deliveries',
  'stops',
  'routes',
  'shifts',
  'drivers',
  'trucks',
  'meta',
] as const;

/** Fleet state: everything `npm run seed` rebuilds. */
const FLEET_SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS trucks (
  id             TEXT PRIMARY KEY,
  plate          TEXT NOT NULL,
  model          TEXT NOT NULL,
  refrigerated   INTEGER NOT NULL CHECK (refrigerated IN (0, 1)),
  temp_min_c     REAL,
  temp_max_c     REAL,
  in_maintenance INTEGER NOT NULL CHECK (in_maintenance IN (0, 1)),
  CHECK ((temp_min_c IS NULL) = (temp_max_c IS NULL))
) STRICT;

CREATE TABLE IF NOT EXISTS drivers (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  license_class TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS shifts (
  driver_id TEXT NOT NULL REFERENCES drivers (id),
  date      TEXT NOT NULL,
  start_at  TEXT NOT NULL,
  end_at    TEXT NOT NULL,
  PRIMARY KEY (driver_id, date)
) STRICT;

CREATE TABLE IF NOT EXISTS routes (
  id                     TEXT PRIMARY KEY,
  date                   TEXT NOT NULL,
  requires_refrigeration INTEGER NOT NULL CHECK (requires_refrigeration IN (0, 1)),
  truck_id               TEXT REFERENCES trucks (id),
  driver_id              TEXT REFERENCES drivers (id)
) STRICT;
CREATE INDEX IF NOT EXISTS routes_by_date ON routes (date);
CREATE INDEX IF NOT EXISTS routes_by_driver ON routes (driver_id, date);

CREATE TABLE IF NOT EXISTS stops (
  route_id  TEXT NOT NULL REFERENCES routes (id),
  seq       INTEGER NOT NULL,
  name      TEXT NOT NULL,
  lat       REAL NOT NULL,
  lon       REAL NOT NULL,
  arrive_at TEXT NOT NULL,
  depart_at TEXT NOT NULL,
  PRIMARY KEY (route_id, seq)
) STRICT;

CREATE TABLE IF NOT EXISTS deliveries (
  id           TEXT PRIMARY KEY,
  route_id     TEXT NOT NULL,
  stop_seq     INTEGER NOT NULL,
  customer     TEXT NOT NULL,
  window_start TEXT NOT NULL,
  window_end   TEXT NOT NULL,
  FOREIGN KEY (route_id, stop_seq) REFERENCES stops (route_id, seq)
) STRICT;
CREATE INDEX IF NOT EXISTS deliveries_by_route ON deliveries (route_id, stop_seq);

CREATE TABLE IF NOT EXISTS temperature_readings (
  truck_id TEXT NOT NULL REFERENCES trucks (id),
  ts       TEXT NOT NULL,
  celsius  REAL NOT NULL,
  PRIMARY KEY (truck_id, ts)
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS temperature_alerts (
  id              TEXT PRIMARY KEY,
  truck_id        TEXT NOT NULL REFERENCES trucks (id),
  started_at      TEXT NOT NULL,
  ended_at        TEXT,
  duration_min    INTEGER NOT NULL,
  peak_c          REAL NOT NULL,
  max_deviation_c REAL NOT NULL,
  severity        TEXT NOT NULL CHECK (severity IN ('warning', 'critical')),
  acknowledged    INTEGER NOT NULL CHECK (acknowledged IN (0, 1)),
  note            TEXT,
  acknowledged_at TEXT,
  acknowledged_by TEXT,
  ack_note        TEXT,
  CHECK ((acknowledged = 1) = (acknowledged_at IS NOT NULL)),
  CHECK ((acknowledged_at IS NULL) = (acknowledged_by IS NULL)),
  CHECK ((acknowledged_at IS NULL) = (ack_note IS NULL))
) STRICT;
CREATE INDEX IF NOT EXISTS alerts_by_start ON temperature_alerts (started_at);
`;

/**
 * Security state: it is not derived from the seed and survives a reseed.
 * The audit log is append-only, enforced by the database itself.
 */
const SECURITY_SCHEMA = `
CREATE TABLE IF NOT EXISTS audit_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  ts            TEXT NOT NULL,
  actor         TEXT NOT NULL,
  tool          TEXT NOT NULL,
  args_hash     TEXT NOT NULL,
  args_redacted TEXT NOT NULL,
  outcome       TEXT NOT NULL CHECK (outcome IN ('ok', 'denied', 'error', 'confirmation_required')),
  duration_ms   INTEGER NOT NULL,
  request_id    TEXT NOT NULL
) STRICT;

CREATE TRIGGER IF NOT EXISTS audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;

CREATE TRIGGER IF NOT EXISTS audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;

CREATE TABLE IF NOT EXISTS api_tokens (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  scopes     TEXT NOT NULL,
  active     INTEGER NOT NULL CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS confirmations (
  token_hash  TEXT PRIMARY KEY,
  actor       TEXT NOT NULL,
  tool        TEXT NOT NULL,
  args_hash   TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  executed_at TEXT,
  result      TEXT,
  CHECK ((executed_at IS NULL) = (result IS NULL))
) STRICT;
`;

/** Opens (and creates if needed) the database at `path`; `:memory:` for tests. */
export function openDatabase(path: string): Database {
  const inMemory = path === ':memory:';
  if (!inMemory) mkdirSync(dirname(path), { recursive: true });

  const db = new BetterSqlite3(path);
  db.pragma('foreign_keys = ON');
  // Several processes may share the file (one per stdio client): wait instead of failing.
  db.pragma('busy_timeout = 5000');
  if (!inMemory) db.pragma('journal_mode = WAL');

  if (db.pragma('user_version', { simple: true }) !== FLEET_SCHEMA_VERSION) {
    for (const table of FLEET_TABLES) db.exec(`DROP TABLE IF EXISTS ${table}`);
    db.pragma(`user_version = ${String(FLEET_SCHEMA_VERSION)}`);
  }
  db.exec(FLEET_SCHEMA);
  db.exec(SECURITY_SCHEMA);
  return db;
}
