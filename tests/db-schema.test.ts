import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { SCHEMA_SQL } from "@/lib/server/schema";

function makeDb() {
  const db = new DatabaseSync(":memory:");
  db.exec(SCHEMA_SQL);
  return db;
}

describe("SQLite schema", () => {
  it("creates the history tables and the singleton collector state", () => {
    const db = makeDb();
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((r) => String((r as { name: string }).name));
    expect(tables).toEqual(
      expect.arrayContaining([
        "samples",
        "totals",
        "cycles",
        "tracker_domains",
        "domain_sync_members",
        "meta",
        "collector_state",
      ]),
    );
    const state = db.prepare("SELECT COUNT(*) AS c FROM collector_state").get() as { c: number };
    expect(state.c).toBe(1);
    db.close();
  });

  it("deduplicates sampled connections and supports history aggregation", () => {
    const db = makeDb();
    const bucket = 1_798_101_480_000;
    const insert = db.prepare(
      `INSERT OR IGNORE INTO samples
       (start_time,end_time,finished,network,site,node_id,user_id,user_ip,host,dest_ip,dest_port,up,down,bucket_ts,tracker,category)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );
    const row = [bucket + 1000, bucket + 2000, 1, "tcp", "", 35, 48510, "1.2.3.4", "www.googletagmanager.com", "9.9.9.9", 443, 100, 2000, bucket, 1, "analytics"];
    insert.run(...row);
    insert.run(...row); // duplicate key ignored
    insert.run(bucket + 3000, bucket + 4000, 1, "tcp", "", 35, 48510, "1.2.3.4", "example.com", "9.9.9.9", 443, 100, 500, bucket, 0, "other");
    db.prepare("INSERT INTO totals (bucket_ts,total,up,down,collected_at) VALUES (?,?,?,?,?)").run(bucket, 2, 200, 2500, bucket);
    db.prepare("INSERT INTO cycles (bucket_ts,collected_at,ok,rows) VALUES (?,?,1,2)").run(bucket, bucket);

    const agg = db
      .prepare(
        `SELECT COUNT(*) AS c, SUM(tracker) AS tracker, COUNT(DISTINCT host) AS hosts
         FROM samples WHERE bucket_ts >= ? AND bucket_ts < ?`,
      )
      .get(bucket, bucket + 60_000) as { c: number; tracker: number; hosts: number };
    expect(agg).toEqual({ c: 2, tracker: 1, hosts: 2 });

    const hour = db
      .prepare(
        `SELECT (bucket_ts / ?) * ? AS ts, COALESCE(SUM(total),0) AS total
         FROM totals WHERE bucket_ts >= ? AND bucket_ts < ? GROUP BY ts`,
      )
      .get(3_600_000, 3_600_000, bucket - 1, bucket + 3_600_000) as { ts: number; total: number };
    expect(hour.ts).toBe(bucket);
    expect(hour.total).toBe(2);
    db.close();
  });

  it("supports consistent full-window user scoring and malware/phishing counts on host search", () => {
    const db = makeDb();
    const bucket = 1_798_101_480_000;
    const insert = db.prepare(
      `INSERT OR IGNORE INTO samples
       (start_time,end_time,finished,network,site,node_id,user_id,user_ip,host,dest_ip,dest_port,up,down,bucket_ts,tracker,category,tracker_domain)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );
    // User 101 has 1 malware tracker hit + 3 normal hits (including github.com)
    insert.run(bucket + 1000, bucket + 2000, 1, "tcp", "", 35, 101, "1.2.3.4", "evil.bad.test", "9.9.9.9", 443, 100, 2000, bucket, 1, "malware", "bad.test");
    insert.run(bucket + 2000, bucket + 3000, 1, "tcp", "", 35, 101, "1.2.3.4", "github.com", "8.8.8.8", 443, 100, 5000, bucket, 0, "other", "");
    insert.run(bucket + 3000, bucket + 4000, 1, "tcp", "", 35, 101, "1.2.3.4", "docs.example.com", "8.8.8.8", 443, 100, 5000, bucket, 0, "other", "");
    insert.run(bucket + 4000, bucket + 5000, 1, "tcp", "", 35, 101, "1.2.3.4", "api.example.com", "8.8.8.8", 443, 100, 5000, bucket, 0, "other", "");

    // Searching by non-tracker host "github.com" resolves user 101 and keeps full-window metrics.
    const matchedIds = (
      db
        .prepare("SELECT DISTINCT user_id FROM samples WHERE bucket_ts >= ? AND bucket_ts < ? AND host LIKE ? ESCAPE '\\'")
        .all(bucket, bucket + 60_000, "%github.com%") as { user_id: number }[]
    ).map((r) => r.user_id);
    expect(matchedIds).toEqual([101]);

    const agg = db
      .prepare(
        `SELECT user_id, COUNT(*) AS conns, COALESCE(SUM(tracker),0) AS tracker_conns,
                COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'malware' THEN 1 ELSE 0 END),0) AS malware_conns,
                COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'phishing' THEN 1 ELSE 0 END),0) AS phishing_conns
         FROM samples WHERE bucket_ts >= ? AND bucket_ts < ? AND user_id IN (?)
         GROUP BY user_id HAVING SUM(tracker) > 0`,
      )
      .get(bucket, bucket + 60_000, 101) as {
      user_id: number;
      conns: number;
      tracker_conns: number;
      malware_conns: number;
      phishing_conns: number;
    };
    expect(agg).toEqual({ user_id: 101, conns: 4, tracker_conns: 1, malware_conns: 1, phishing_conns: 0 });
    db.close();
  });
});
