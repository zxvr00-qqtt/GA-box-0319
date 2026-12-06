-- v34: chat media + location messages, and the per-player location choice log.
-- Applied once through the D1 query API; every statement is additive.
ALTER TABLE chat_messages ADD COLUMN kind TEXT NOT NULL DEFAULT 'text';
ALTER TABLE chat_messages ADD COLUMN meta TEXT;
CREATE TABLE IF NOT EXISTS location_consent (
  player TEXT PRIMARY KEY,
  choice TEXT NOT NULL,
  permission TEXT,
  device TEXT,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS location_consent_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player TEXT NOT NULL,
  choice TEXT NOT NULL,
  permission TEXT,
  device TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS location_consent_log_player_at ON location_consent_log (player, at);
