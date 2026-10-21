'use strict';

const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'groomroom.db');

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Databases created before accounts existed get the column added in place.
try {
  const cols = db.prepare("PRAGMA table_info(customers)").all().map((c) => c.name);
  if (!cols.includes('user_id')) db.exec('ALTER TABLE customers ADD COLUMN user_id TEXT');
} catch (_) {
  /* fresh database — the CREATE above already includes it */
}

db.exec(`
CREATE TABLE IF NOT EXISTS customers (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  phone       TEXT NOT NULL,
  phone_key   TEXT NOT NULL UNIQUE,
  email       TEXT,
  user_id     TEXT,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dogs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  breed       TEXT,
  size        TEXT,
  notes       TEXT,
  created_at  TEXT NOT NULL,
  UNIQUE (customer_id, name)
);

CREATE TABLE IF NOT EXISTS bookings (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  code            TEXT NOT NULL UNIQUE,
  customer_id     INTEGER NOT NULL REFERENCES customers(id),
  dog_id          INTEGER NOT NULL REFERENCES dogs(id),
  service_id      TEXT NOT NULL,
  service_name    TEXT NOT NULL,
  price_cents     INTEGER NOT NULL,
  duration_min    INTEGER NOT NULL,
  date            TEXT NOT NULL,
  start_time      TEXT NOT NULL,
  end_time        TEXT NOT NULL,
  start_min       INTEGER NOT NULL,
  end_min         INTEGER NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pending',
  deposit_cents   INTEGER NOT NULL DEFAULT 2900,
  payment_status  TEXT NOT NULL DEFAULT 'unpaid',
  payment_ref     TEXT,
  hold_expires_at TEXT,
  reminder_due_at TEXT,
  reminder_sent_at TEXT,
  notes           TEXT,
  source          TEXT NOT NULL DEFAULT 'online',
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bookings_date ON bookings(date);
CREATE INDEX IF NOT EXISTS idx_bookings_customer ON bookings(customer_id);
CREATE INDEX IF NOT EXISTS idx_dogs_customer ON dogs(customer_id);

CREATE TABLE IF NOT EXISTS messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id  INTEGER REFERENCES bookings(id) ON DELETE SET NULL,
  phone       TEXT NOT NULL,
  body        TEXT NOT NULL,
  kind        TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
`);

module.exports = { db, DB_PATH, ...require('./dates') };
