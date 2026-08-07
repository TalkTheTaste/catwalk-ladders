-- D1 schema for Catwalks & Ladders by ABT

CREATE TABLE IF NOT EXISTS orders (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  ref                  TEXT UNIQUE NOT NULL,
  created_at           TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at           TEXT NOT NULL DEFAULT (datetime('now')),
  first_name           TEXT NOT NULL,
  last_name            TEXT NOT NULL,
  email                TEXT NOT NULL,
  phone                TEXT NOT NULL,
  address              TEXT NOT NULL,
  notes                TEXT DEFAULT '',
  material             TEXT NOT NULL,
  length_m             REAL NOT NULL,
  cage                 INTEGER NOT NULL DEFAULT 0,
  cage_length_m        REAL,
  coating              TEXT NOT NULL,
  load_capacity        TEXT NOT NULL,
  total_aed            REAL NOT NULL,
  stripe_session_id    TEXT,
  stripe_pi_id         TEXT,
  payment_status       TEXT NOT NULL DEFAULT 'unpaid',
  status               TEXT NOT NULL DEFAULT 'awaiting_payment',
  admin_notes          TEXT DEFAULT '',
  delivery             INTEGER NOT NULL DEFAULT 0,
  delivery_type        TEXT DEFAULT 'none',
  include_installation INTEGER NOT NULL DEFAULT 0,
  payment_method       TEXT NOT NULL DEFAULT 'stripe',
  bank_ref             TEXT DEFAULT '',
  bank_screenshot_note TEXT DEFAULT '',
  screenshot_file      TEXT DEFAULT '',
  ral_code             TEXT DEFAULT 'RAL 9010',
  load_report          INTEGER NOT NULL DEFAULT 0,
  product_type         TEXT DEFAULT 'ladder'
);

CREATE INDEX IF NOT EXISTS idx_ref     ON orders(ref);
CREATE INDEX IF NOT EXISTS idx_session ON orders(stripe_session_id);
CREATE INDEX IF NOT EXISTS idx_status  ON orders(status);

-- Pricing stored as a single JSON row (replaces pricing.json filesystem approach)
CREATE TABLE IF NOT EXISTS pricing (
  id    INTEGER PRIMARY KEY CHECK (id = 1),
  data  TEXT NOT NULL
);
