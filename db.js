'use strict';
// Warstwa bazy danych: wbudowany w Node.js moduł node:sqlite (Node >= 22.13), bez zewnętrznych zależności.
const origEmit = process.emitWarning;
process.emitWarning = function (w, ...a) {
  if (/sqlite/i.test(String((w && w.message) || w))) return; // ukryj ostrzeżenie "experimental"
  return origEmit.call(process, w, ...a);
};

let DatabaseSync;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch {
  console.error('Ta aplikacja wymaga Node.js w wersji 22.13 lub nowszej (moduł node:sqlite). Zainstaluj aktualną wersję LTS ze strony nodejs.org.');
  process.exit(1);
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  username    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name        TEXT NOT NULL,
  role        TEXT NOT NULL CHECK (role IN ('admin','trainer','client')),
  trainer_id  INTEGER REFERENCES users(id),
  pass_hash   TEXT NOT NULL,
  must_change INTEGER NOT NULL DEFAULT 0,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_trainer ON users(trainer_id);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- client_id NULL = szablon trenera
CREATE TABLE IF NOT EXISTS plans (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id   INTEGER NOT NULL REFERENCES users(id),
  client_id  INTEGER REFERENCES users(id),
  name       TEXT NOT NULL,
  data       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_plans_client ON plans(client_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_plans_owner ON plans(owner_id, client_id);

CREATE TABLE IF NOT EXISTS workouts (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id   INTEGER NOT NULL REFERENCES users(id),
  plan_id   INTEGER,
  plan_name TEXT,
  day_name  TEXT,
  date      INTEGER NOT NULL,
  minutes   INTEGER,
  data      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_workouts_user ON workouts(user_id, date DESC);

CREATE TABLE IF NOT EXISTS custom_exercises (
  id       TEXT PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  data     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_custom_owner ON custom_exercises(owner_id);

-- domyślne parametry ćwiczenia ustawione przez trenera (kopiowane do planu przy dodawaniu)
CREATE TABLE IF NOT EXISTS exercise_defaults (
  owner_id INTEGER NOT NULL REFERENCES users(id),
  ex_id    TEXT NOT NULL,
  data     TEXT NOT NULL,
  PRIMARY KEY (owner_id, ex_id)
);

CREATE TABLE IF NOT EXISTS videos (
  owner_id INTEGER NOT NULL REFERENCES users(id),
  ex_id    TEXT NOT NULL,
  url      TEXT NOT NULL,
  PRIMARY KEY (owner_id, ex_id)
);

-- pomiary ciała podopiecznego
CREATE TABLE IF NOT EXISTS measures (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date    INTEGER NOT NULL,
  weight  REAL, chest REAL, waist REAL, hips REAL, arm REAL, thigh REAL
);
CREATE INDEX IF NOT EXISTS idx_measures_user ON measures(user_id, date DESC);
`;

// dodawanie kolumn do istniejących baz (bez utraty danych)
function addCol(db, table, col, def) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((r) => r.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}

function open(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  addCol(db, 'workouts', 'comment', 'TEXT');
  addCol(db, 'workouts', 'feel', 'INTEGER');
  addCol(db, 'workouts', 'records', 'TEXT');
  addCol(db, 'users', 'coach_msg', 'TEXT');
  addCol(db, 'users', 'coach_msg_at', 'INTEGER');
  return db;
}

function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignoruj */ }
    throw e;
  }
}

module.exports = { open, tx };
