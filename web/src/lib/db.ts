import "server-only";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

// One SQLite file for the MVP. Swap for Postgres when the site goes public (same tables).
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  steamid     TEXT PRIMARY KEY,
  name        TEXT,
  avatar      TEXT,
  created_at  TEXT NOT NULL,
  last_login  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS trainer_settings (
  steamid     TEXT PRIMARY KEY REFERENCES users(steamid),
  json        TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS trainer_results (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  steamid     TEXT NOT NULL REFERENCES users(steamid),
  client_id   TEXT NOT NULL,
  mode        TEXT NOT NULL,
  difficulty  TEXT NOT NULL,
  daily       INTEGER NOT NULL,
  daily_key   TEXT,
  warmup      INTEGER NOT NULL,
  score       REAL NOT NULL,
  accuracy    REAL NOT NULL,
  sensitivity REAL NOT NULL,
  json        TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  UNIQUE (steamid, client_id)
);
CREATE INDEX IF NOT EXISTS trainer_results_user_mode ON trainer_results (steamid, mode, finished_at);
CREATE TABLE IF NOT EXISTS settings_tests (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  steamid     TEXT NOT NULL REFERENCES users(steamid),
  kind        TEXT NOT NULL,          -- 'sens'
  old_value   REAL,
  new_value   REAL,
  json        TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS settings_tests_user ON settings_tests (steamid, kind, created_at);
CREATE TABLE IF NOT EXISTS player_profile (
  steamid     TEXT PRIMARY KEY REFERENCES users(steamid),
  json        TEXT NOT NULL,          -- rank, dpi, current sens, ...
  updated_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS matches (
  id          TEXT PRIMARY KEY,       -- random, also the file name under data/matches
  steamid     TEXT NOT NULL REFERENCES users(steamid),
  source      TEXT NOT NULL,          -- 'upload' | 'auto'
  file_name   TEXT,
  file_size   INTEGER,
  status      TEXT NOT NULL,          -- queued | parsing | done | failed | not_in_demo
  error       TEXT,
  attempts    INTEGER NOT NULL DEFAULT 0,
  map         TEXT,
  summary     TEXT,                   -- JSON: score, player line, detectors (full result is in the file)
  created_at  TEXT NOT NULL,
  started_at  TEXT,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS matches_user ON matches (steamid, created_at);
CREATE INDEX IF NOT EXISTS matches_status ON matches (status, created_at);
CREATE TABLE IF NOT EXISTS claude_calls (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  backend            TEXT NOT NULL,     -- 'api' | 'subscription'
  purpose            TEXT NOT NULL,     -- 'review', ...
  match_id           TEXT,
  model              TEXT NOT NULL,
  input_tokens       INTEGER NOT NULL DEFAULT 0,
  output_tokens      INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens  INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd           REAL NOT NULL DEFAULT 0,  -- API only; subscription calls are 0
  ok                 INTEGER NOT NULL,
  error              TEXT,
  created_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS claude_calls_month ON claude_calls (backend, created_at);
CREATE TABLE IF NOT EXISTS match_reviews (
  match_id    TEXT PRIMARY KEY REFERENCES matches(id) ON DELETE CASCADE,
  status      TEXT NOT NULL,          -- queued | running | done | failed
  backend     TEXT,
  json        TEXT,                   -- the review (rounds, patterns, focus)
  error       TEXT,
  cost_usd    REAL,
  created_at  TEXT NOT NULL,
  finished_at TEXT
);
CREATE TABLE IF NOT EXISTS auto_fetch (
  steamid        TEXT NOT NULL REFERENCES users(steamid) ON DELETE CASCADE,
  valve_match_id TEXT NOT NULL,         -- one row per ZeroStrike match we saw: never fetched twice
  match_id       TEXT,                  -- our match once the demo is downloaded
  state          TEXT NOT NULL,         -- downloading | queued | expired | failed | skipped
  error          TEXT,
  map            TEXT,
  played_at      TEXT,
  created_at     TEXT NOT NULL,
  PRIMARY KEY (steamid, valve_match_id)
);
CREATE TABLE IF NOT EXISTS auto_fetch_status (
  steamid     TEXT PRIMARY KEY REFERENCES users(steamid) ON DELETE CASCADE,
  connected   INTEGER NOT NULL,         -- ZeroStrike tracks this player (auth code saved there)
  poll_error  TEXT,                     -- ZeroStrike's message, e.g. waiting for a first share code
  error       TEXT,                     -- our own error talking to ZeroStrike
  checked_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS challenge (
  steamid     TEXT PRIMARY KEY REFERENCES users(steamid) ON DELETE CASCADE,
  started_at  TEXT NOT NULL,          -- matches before this = "before", after = "after"
  revealed_at TEXT                    -- the result stays hidden until the player reveals it (on camera)
);
CREATE TABLE IF NOT EXISTS openid_nonces (
  nonce       TEXT PRIMARY KEY,
  created_at  TEXT NOT NULL
);
`;

const g = globalThis as unknown as { __coachDb?: DatabaseSync; __coachSchema?: string };

export function db(): DatabaseSync {
  if (g.__coachDb) {
    // Dev hot reload keeps the old connection: apply new tables when the schema text changed.
    if (g.__coachSchema !== SCHEMA) {
      g.__coachDb.exec(SCHEMA);
      g.__coachSchema = SCHEMA;
    }
    return g.__coachDb;
  }
  const file = process.env.COACH_DB_PATH || path.join(process.cwd(), "data", "coach.db");
  mkdirSync(path.dirname(file), { recursive: true });
  const d = new DatabaseSync(file);
  d.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  d.exec(SCHEMA);
  g.__coachDb = d;
  g.__coachSchema = SCHEMA;
  return d;
}

export const now = () => new Date().toISOString();
