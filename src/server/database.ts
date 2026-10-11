import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
export function openDatabase(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode=WAL;');
  const schemaVersion = db.prepare('PRAGMA user_version').get()!.user_version as number;
  if (schemaVersion > 1) { db.close(); throw new Error('Unsupported database schema version'); }
  if (schemaVersion === 1) return db;
  try {
  db.exec(`BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
    created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, gm_id TEXT NOT NULL REFERENCES sessions(id),
    archived INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1,
    invite_hash TEXT NOT NULL UNIQUE, initiative TEXT NOT NULL, shared_note TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS memberships (
    room_id TEXT NOT NULL REFERENCES rooms(id), session_id TEXT NOT NULL REFERENCES sessions(id),
    character_id TEXT REFERENCES characters(id) ON DELETE SET NULL, joined_at INTEGER NOT NULL, private_note TEXT NOT NULL,
    PRIMARY KEY(room_id, session_id)
  );
  CREATE TABLE IF NOT EXISTS characters (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES sessions(id), version INTEGER NOT NULL, data TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS rolls (
    id TEXT PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms(id), author_id TEXT NOT NULL REFERENCES sessions(id),
    request_id TEXT NOT NULL, payload_hash TEXT NOT NULL, sequence INTEGER NOT NULL, visibility TEXT NOT NULL CHECK(visibility IN ('public','gm')),
    receipt TEXT NOT NULL, UNIQUE(room_id,author_id,request_id), UNIQUE(room_id,sequence)
  );
  CREATE INDEX IF NOT EXISTS roll_history ON rolls(room_id,sequence DESC);
  CREATE INDEX IF NOT EXISTS character_owner ON characters(owner_id);
  PRAGMA user_version=1; COMMIT;`);
  } catch (error) { db.close(); throw error; }
  return db;
}
