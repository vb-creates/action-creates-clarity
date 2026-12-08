import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export type DB = DatabaseSync;

const MEMORY = ":memory:";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS voice_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS people (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  handle TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  x_user_id TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS people_handle ON people (lower(handle));
CREATE TABLE IF NOT EXISTS targets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  tweet_id TEXT NOT NULL,
  text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  draft TEXT NOT NULL DEFAULT '',
  ai_drafts TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  UNIQUE (person_id, tweet_id)
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  draft_text TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_person ON events (person_id, at);
CREATE TABLE IF NOT EXISTS journal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS my_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  journal_id INTEGER REFERENCES journal (id) ON DELETE SET NULL,
  draft_text TEXT NOT NULL,
  text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  posted_url TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  posted_at TEXT
);
CREATE TABLE IF NOT EXISTS candidates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tweet_id TEXT NOT NULL UNIQUE,
  url TEXT NOT NULL,
  text TEXT NOT NULL,
  handle TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  x_user_id TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '',
  followers INTEGER NOT NULL DEFAULT 0,
  likes INTEGER NOT NULL DEFAULT 0,
  replies INTEGER NOT NULL DEFAULT 0,
  reposts INTEGER NOT NULL DEFAULT 0,
  posted_at TEXT NOT NULL DEFAULT '',
  topic TEXT NOT NULL DEFAULT '',
  score INTEGER NOT NULL DEFAULT 0,
  reasons TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'new',
  found_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS candidates_status ON candidates (status, score);
`;

// Next.js reloads modules in development. Keeping the connections on globalThis
// stops every reload from opening the file again.
const shared = globalThis as typeof globalThis & { accDatabases?: Map<string, DB> };

function databaseFile(): string {
  const configured = process.env.ACC_DB_PATH;
  if (configured === MEMORY) return MEMORY;
  return path.resolve(configured || path.join(process.cwd(), "data", "acc.sqlite"));
}

/** Opens a database and creates the tables. ":memory:" is allowed. */
export function openDatabase(file: string): DB {
  const isFile = file !== MEMORY;
  if (isFile) mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys = ON");
  if (isFile) db.exec("PRAGMA journal_mode = WAL");
  db.exec(SCHEMA);
  return db;
}

/** The app's database: the file from ACC_DB_PATH, else data/acc.sqlite. */
export function getDb(): DB {
  const file = databaseFile();
  const open = (shared.accDatabases ??= new Map<string, DB>());
  let db = open.get(file);
  if (!db) {
    db = openDatabase(file);
    open.set(file, db);
  }
  return db;
}
