/**
 * SQLite schema for the local history store. Kept free of runtime imports so
 * scripts (seed / QA) can reuse the exact same DDL.
 */
export const SCHEMA_VERSION = 2;

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Tracker / ad / malware domains. Suffix matching is applied by the matcher.
CREATE TABLE IF NOT EXISTS tracker_domains (
  domain     TEXT PRIMARY KEY,
  category   TEXT NOT NULL DEFAULT 'blocklist',
  source     TEXT NOT NULL DEFAULT 'bundled',
  updated_at INTEGER NOT NULL
);

-- Domains last written by the scheduled domain-list sync, with source attribution.
CREATE TABLE IF NOT EXISTS domain_sync_members (
  domain   TEXT PRIMARY KEY,
  source   TEXT NOT NULL,
  category TEXT NOT NULL
);

-- Sampled access-log connections (up to 200 per minute, the MCP page cap).
CREATE TABLE IF NOT EXISTS samples (
  id          INTEGER PRIMARY KEY,
  start_time  INTEGER NOT NULL,
  end_time    INTEGER NOT NULL,
  finished    INTEGER NOT NULL DEFAULT 0,
  network     TEXT    NOT NULL DEFAULT '',
  site        TEXT    NOT NULL DEFAULT '',
  node_id     INTEGER NOT NULL,
  user_id     INTEGER NOT NULL,
  user_ip     TEXT    NOT NULL DEFAULT '',
  host        TEXT    NOT NULL DEFAULT '',
  dest_ip     TEXT    NOT NULL DEFAULT '',
  dest_port   INTEGER NOT NULL DEFAULT 0,
  up          INTEGER NOT NULL DEFAULT 0,
  down        INTEGER NOT NULL DEFAULT 0,
  bucket_ts   INTEGER NOT NULL,
  tracker     INTEGER NOT NULL DEFAULT 0,
  category    TEXT    NOT NULL DEFAULT 'other',
  tracker_domain TEXT NOT NULL DEFAULT '',
  UNIQUE (start_time, node_id, user_id, user_ip, dest_ip, dest_port, network)
);
CREATE INDEX IF NOT EXISTS samples_bucket  ON samples (bucket_ts);
CREATE INDEX IF NOT EXISTS samples_user    ON samples (user_id, bucket_ts);
CREATE INDEX IF NOT EXISTS samples_host    ON samples (host, bucket_ts);
CREATE INDEX IF NOT EXISTS samples_node    ON samples (node_id, bucket_ts);
CREATE INDEX IF NOT EXISTS samples_tracker ON samples (tracker, bucket_ts, user_id, host);

-- One row per collection attempt (aligned minute).
CREATE TABLE IF NOT EXISTS cycles (
  bucket_ts   INTEGER PRIMARY KEY,
  collected_at INTEGER NOT NULL,
  ok          INTEGER NOT NULL,
  rows        INTEGER NOT NULL DEFAULT 0,
  latency_ms  INTEGER,
  note        TEXT
);

-- Exact totals straight from the MCP (page_size = 1), every 5 minutes.
CREATE TABLE IF NOT EXISTS totals (
  bucket_ts  INTEGER PRIMARY KEY,
  total      INTEGER NOT NULL,
  up         INTEGER NOT NULL,
  down       INTEGER NOT NULL,
  collected_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS collector_state (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  running      INTEGER NOT NULL DEFAULT 0,
  last_run_at  INTEGER NOT NULL DEFAULT 0,
  last_ok_at   INTEGER NOT NULL DEFAULT 0,
  last_error_at INTEGER NOT NULL DEFAULT 0,
  last_error   TEXT NOT NULL DEFAULT '',
  failures     INTEGER NOT NULL DEFAULT 0,
  next_run_at  INTEGER NOT NULL DEFAULT 0,
  cycle_sec    INTEGER NOT NULL DEFAULT 60
);
INSERT OR IGNORE INTO collector_state (id) VALUES (1);

PRAGMA user_version = ${SCHEMA_VERSION};
`;
