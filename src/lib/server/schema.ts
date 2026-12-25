/**
 * SQLite schema for the local history store. Kept free of runtime imports so
 * scripts (seed / QA) can reuse the exact same DDL.
 */
export const SCHEMA_VERSION = 3;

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

-- ── Awareness pre-aggregation tables (minute + hour rollups + latest-seen) ──
-- Maintained transactionally by the collector and automatically caught up via
-- rollup_dirty triggers when samples are inserted/deleted directly (seed/tests).
CREATE TABLE IF NOT EXISTS rollup_dirty (
  bucket_ts INTEGER PRIMARY KEY
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS rollup_minute_user (
  bucket_ts    INTEGER NOT NULL,
  user_id      INTEGER NOT NULL,
  conns        INTEGER NOT NULL,
  up           INTEGER NOT NULL,
  down         INTEGER NOT NULL,
  tracker      INTEGER NOT NULL,
  malware      INTEGER NOT NULL,
  phishing     INTEGER NOT NULL,
  fraud        INTEGER NOT NULL,
  scam         INTEGER NOT NULL,
  gambling     INTEGER NOT NULL,
  high_risk    INTEGER NOT NULL,
  td           INTEGER NOT NULL,
  high_risk_td INTEGER NOT NULL,
  hosts        INTEGER NOT NULL,
  ports        INTEGER NOT NULL,
  ips          INTEGER NOT NULL,
  PRIMARY KEY (bucket_ts, user_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS rollup_minute_user_uid ON rollup_minute_user (user_id, bucket_ts);

CREATE TABLE IF NOT EXISTS rollup_minute_domain (
  bucket_ts      INTEGER NOT NULL,
  user_id        INTEGER NOT NULL,
  tracker_domain TEXT    NOT NULL,
  category       TEXT    NOT NULL,
  conns          INTEGER NOT NULL,
  up             INTEGER NOT NULL,
  down           INTEGER NOT NULL,
  PRIMARY KEY (bucket_ts, user_id, tracker_domain, category)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS rollup_minute_domain_dom ON rollup_minute_domain (tracker_domain, category, bucket_ts);
CREATE INDEX IF NOT EXISTS rollup_minute_domain_uid ON rollup_minute_domain (user_id, bucket_ts);

CREATE TABLE IF NOT EXISTS rollup_hour_fleet (
  hour_ts       INTEGER PRIMARY KEY,
  samples       INTEGER NOT NULL,
  up            INTEGER NOT NULL,
  down          INTEGER NOT NULL,
  tracker       INTEGER NOT NULL,
  users         INTEGER NOT NULL,
  tracker_users INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS rollup_15m_fleet (
  bucket_ts     INTEGER PRIMARY KEY,
  samples       INTEGER NOT NULL,
  tracker       INTEGER NOT NULL,
  users         INTEGER NOT NULL,
  tracker_users INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS rollup_5m_fleet (
  bucket_ts     INTEGER PRIMARY KEY,
  samples       INTEGER NOT NULL,
  tracker       INTEGER NOT NULL,
  users         INTEGER NOT NULL,
  tracker_users INTEGER NOT NULL
) WITHOUT ROWID;

-- Completed-hour cumulative user prefix sums for O(active users) 6h/24h/time-travel reads.
CREATE TABLE IF NOT EXISTS rollup_hour_user_cum (
  hour_ts     INTEGER NOT NULL,
  user_id     INTEGER NOT NULL,
  conns       INTEGER NOT NULL,
  up          INTEGER NOT NULL,
  down        INTEGER NOT NULL,
  tracker     INTEGER NOT NULL,
  malware     INTEGER NOT NULL,
  phishing    INTEGER NOT NULL,
  fraud       INTEGER NOT NULL,
  scam        INTEGER NOT NULL,
  gambling    INTEGER NOT NULL,
  high_risk   INTEGER NOT NULL,
  last_bucket INTEGER NOT NULL,
  PRIMARY KEY (hour_ts, user_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS rollup_hour_user (
  user_id     INTEGER NOT NULL,
  hour_ts     INTEGER NOT NULL,
  conns       INTEGER NOT NULL,
  up          INTEGER NOT NULL,
  down        INTEGER NOT NULL,
  tracker     INTEGER NOT NULL,
  malware     INTEGER NOT NULL,
  phishing    INTEGER NOT NULL,
  fraud       INTEGER NOT NULL,
  scam        INTEGER NOT NULL,
  gambling    INTEGER NOT NULL,
  high_risk   INTEGER NOT NULL,
  last_bucket INTEGER NOT NULL,
  PRIMARY KEY (user_id, hour_ts)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS rollup_hour_user_hr ON rollup_hour_user (hour_ts);

CREATE TABLE IF NOT EXISTS rollup_hour_domain (
  user_id        INTEGER NOT NULL,
  hour_ts        INTEGER NOT NULL,
  tracker_domain TEXT    NOT NULL,
  category       TEXT    NOT NULL,
  conns          INTEGER NOT NULL,
  up             INTEGER NOT NULL,
  down           INTEGER NOT NULL,
  PRIMARY KEY (user_id, hour_ts, tracker_domain, category)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS rollup_hour_domain_hr  ON rollup_hour_domain (hour_ts);
CREATE INDEX IF NOT EXISTS rollup_hour_domain_dom ON rollup_hour_domain (tracker_domain, category, hour_ts);

CREATE TABLE IF NOT EXISTS rollup_hour_domain_agg (
  hour_ts        INTEGER NOT NULL,
  tracker_domain TEXT    NOT NULL,
  category       TEXT    NOT NULL,
  conns          INTEGER NOT NULL,
  up             INTEGER NOT NULL,
  down           INTEGER NOT NULL,
  PRIMARY KEY (hour_ts, tracker_domain, category)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS rollup_hour_user_ip (
  user_id INTEGER NOT NULL,
  hour_ts INTEGER NOT NULL,
  user_ip TEXT    NOT NULL,
  node_id INTEGER NOT NULL,
  conns   INTEGER NOT NULL,
  PRIMARY KEY (user_id, hour_ts, user_ip, node_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS rollup_hour_user_ip_hr ON rollup_hour_user_ip (hour_ts);

-- Per-user total across retained history (~1 row per active user) for <2ms live 72h reads.
CREATE TABLE IF NOT EXISTS rollup_user_total (
  user_id     INTEGER PRIMARY KEY,
  conns       INTEGER NOT NULL,
  up          INTEGER NOT NULL,
  down        INTEGER NOT NULL,
  tracker     INTEGER NOT NULL,
  malware     INTEGER NOT NULL,
  phishing    INTEGER NOT NULL,
  fraud       INTEGER NOT NULL,
  scam        INTEGER NOT NULL,
  gambling    INTEGER NOT NULL,
  high_risk   INTEGER NOT NULL,
  last_bucket INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS rollup_host_latest (
  host        TEXT    PRIMARY KEY,
  last_bucket INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS rollup_host_latest_ts ON rollup_host_latest (last_bucket);

CREATE TABLE IF NOT EXISTS rollup_user_latest (
  user_id             INTEGER PRIMARY KEY,
  last_bucket         INTEGER NOT NULL,
  last_tracker_bucket INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS rollup_user_latest_ts  ON rollup_user_latest (last_bucket);
CREATE INDEX IF NOT EXISTS rollup_user_latest_tts ON rollup_user_latest (last_tracker_bucket);

CREATE TABLE IF NOT EXISTS rollup_domain_latest (
  tracker_domain TEXT    PRIMARY KEY,
  last_bucket    INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS rollup_domain_latest_ts ON rollup_domain_latest (last_bucket);

CREATE TABLE IF NOT EXISTS rollup_user_domain_latest (
  user_id        INTEGER NOT NULL,
  tracker_domain TEXT    NOT NULL,
  category       TEXT    NOT NULL,
  last_bucket    INTEGER NOT NULL,
  PRIMARY KEY (user_id, tracker_domain, category)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS rollup_user_domain_latest_uid_ts ON rollup_user_domain_latest (user_id, last_bucket);
CREATE INDEX IF NOT EXISTS rollup_user_domain_latest_dom_ts ON rollup_user_domain_latest (tracker_domain, category, last_bucket);
CREATE INDEX IF NOT EXISTS rollup_user_domain_latest_ts     ON rollup_user_domain_latest (last_bucket);

CREATE TABLE IF NOT EXISTS rollup_user_host_latest (
  user_id     INTEGER NOT NULL,
  host        TEXT    NOT NULL,
  last_bucket INTEGER NOT NULL,
  PRIMARY KEY (user_id, host)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS rollup_user_host_latest_uid_ts ON rollup_user_host_latest (user_id, last_bucket);
CREATE INDEX IF NOT EXISTS rollup_user_host_latest_ts     ON rollup_user_host_latest (last_bucket);

CREATE TRIGGER IF NOT EXISTS samples_ai_dirty AFTER INSERT ON samples
BEGIN
  INSERT OR IGNORE INTO rollup_dirty (bucket_ts) VALUES (NEW.bucket_ts);
END;

CREATE TRIGGER IF NOT EXISTS samples_ad_dirty AFTER DELETE ON samples
BEGIN
  INSERT OR IGNORE INTO rollup_dirty (bucket_ts) VALUES (OLD.bucket_ts);
  INSERT INTO meta (key, value) VALUES ('rollup_latest_stale', '1')
    ON CONFLICT(key) DO UPDATE SET value = '1';
END;

CREATE TRIGGER IF NOT EXISTS samples_au_dirty AFTER UPDATE ON samples
BEGIN
  INSERT OR IGNORE INTO rollup_dirty (bucket_ts) VALUES (OLD.bucket_ts);
  INSERT OR IGNORE INTO rollup_dirty (bucket_ts) VALUES (NEW.bucket_ts);
  INSERT INTO meta (key, value) VALUES ('rollup_latest_stale', '1')
    ON CONFLICT(key) DO UPDATE SET value = '1';
END;

PRAGMA user_version = ${SCHEMA_VERSION};
`;
