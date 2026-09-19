import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import type { Database } from 'better-sqlite3';

/** Fleet state only. Tables for API tokens and the audit log arrive with their milestone. */
const SCHEMA = `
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
  note            TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS alerts_by_start ON temperature_alerts (started_at);
`;

/** Opens (and creates if needed) the database at `path`; `:memory:` for tests. */
export function openDatabase(path: string): Database {
  const inMemory = path === ':memory:';
  if (!inMemory) mkdirSync(dirname(path), { recursive: true });

  const db = new BetterSqlite3(path);
  db.pragma('foreign_keys = ON');
  if (!inMemory) db.pragma('journal_mode = WAL');
  db.exec(SCHEMA);
  return db;
}
