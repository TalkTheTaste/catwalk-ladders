const sqlite3 = require('sqlite3').verbose();
const path    = require('path');
const fs      = require('fs');

const dbDir = path.join(__dirname, '../db');
if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });

const DB_PATH = path.join(dbDir, 'orders.db');
const db = new sqlite3.Database(DB_PATH, (err) => {
  if (err) { console.error('[DB] Failed to open database:', err.message); process.exit(1); }
  console.log('[DB] Connected to SQLite at:', DB_PATH);
});

db.serialize(() => {
  db.run('PRAGMA journal_mode = WAL');
  db.run(`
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
      load_report          INTEGER NOT NULL DEFAULT 0
    )
  `, (err) => {
    if (err) console.error('[DB] Table creation error:', err.message);
    else console.log('[DB] Orders table ready');
  });

  db.run(`CREATE INDEX IF NOT EXISTS idx_ref     ON orders(ref)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_session ON orders(stripe_session_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_status  ON orders(status)`);

  // Safe migrations for existing DBs
  const migrations = [
    `ALTER TABLE orders ADD COLUMN delivery INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE orders ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'stripe'`,
    `ALTER TABLE orders ADD COLUMN bank_ref TEXT DEFAULT ''`,
    `ALTER TABLE orders ADD COLUMN bank_screenshot_note TEXT DEFAULT ''`,
    `ALTER TABLE orders ADD COLUMN screenshot_file TEXT DEFAULT ''`,
    `ALTER TABLE orders ADD COLUMN delivery_type TEXT DEFAULT 'none'`,
    `ALTER TABLE orders ADD COLUMN include_installation INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE orders ADD COLUMN ral_code TEXT DEFAULT 'RAL 9010'`,
    `ALTER TABLE orders ADD COLUMN load_report INTEGER NOT NULL DEFAULT 0`,
  ];
  migrations.forEach(sql => {
    db.run(sql, (err) => {
      if (err && !err.message.includes('duplicate column')) {
        console.error('[DB] Migration error:', err.message);
      }
    });
  });
});

db.getAsync = (sql, params=[]) => new Promise((res, rej) =>
  db.get(sql, params, (err, row) => err ? rej(err) : res(row))
);
db.allAsync = (sql, params=[]) => new Promise((res, rej) =>
  db.all(sql, params, (err, rows) => err ? rej(err) : res(rows))
);
db.runAsync = (sql, params=[]) => new Promise((res, rej) =>
  db.run(sql, params, function(err) { err ? rej(err) : res({ lastID: this.lastID, changes: this.changes }); })
);

db.ready = () => new Promise((res) => {
  db.get('SELECT name FROM sqlite_master WHERE type="table" AND name="orders"', [], (err, row) => {
    if (row) { res(); return; }
    const check = setInterval(() => {
      db.get('SELECT name FROM sqlite_master WHERE type="table" AND name="orders"', [], (err, row) => {
        if (row) { clearInterval(check); res(); }
      });
    }, 100);
  });
});

module.exports = db;
