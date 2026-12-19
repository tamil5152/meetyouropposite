CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  room TEXT NOT NULL,
  reason TEXT NOT NULL,
  reporter_gid TEXT NOT NULL,
  reporter_dev TEXT NOT NULL,
  offender_gid TEXT NOT NULL,
  offender_dev TEXT,
  offender_name TEXT NOT NULL,
  transcript TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX reports_offender ON reports (offender_gid, created_at);

-- key is a guest id or a device hash. Raw IP addresses are never stored.
CREATE TABLE bans (
  key TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  until INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE oppo_usage (
  key TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (key, day)
) WITHOUT ROWID;
