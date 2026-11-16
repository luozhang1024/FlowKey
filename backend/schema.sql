PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS schema_versions (version INTEGER PRIMARY KEY);
INSERT OR IGNORE INTO schema_versions VALUES (1);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, identity TEXT NOT NULL UNIQUE, email TEXT NOT NULL,
  password TEXT, role TEXT NOT NULL DEFAULT 'member', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL,
  created_at INTEGER NOT NULL, revoked_at INTEGER, client_key TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  device_id TEXT NOT NULL REFERENCES devices(id), access_hash TEXT NOT NULL UNIQUE,
  refresh_hash TEXT NOT NULL UNIQUE, access_expires INTEGER NOT NULL,
  refresh_expires INTEGER NOT NULL, revoked_at INTEGER
);
CREATE TABLE IF NOT EXISTS login_attempts (
  bucket TEXT PRIMARY KEY, started_at INTEGER NOT NULL, attempts INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS refresh_history (
  token_hash TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id)
);
CREATE TABLE IF NOT EXISTS oidc_logins (
  ticket_hash TEXT PRIMARY KEY, device_code TEXT NOT NULL, name TEXT NOT NULL,
  expires_at INTEGER NOT NULL, next_poll INTEGER NOT NULL, interval INTEGER NOT NULL,
  client_key TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL,
  price_cents INTEGER NOT NULL CHECK(price_cents > 0), currency TEXT NOT NULL,
  duration_days INTEGER NOT NULL CHECK(duration_days > 0),
  credits INTEGER NOT NULL CHECK(credits > 0), entitlements TEXT NOT NULL,
  published INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS plan_snapshot_immutable BEFORE UPDATE ON plans
WHEN NEW.id != OLD.id OR NEW.name != OLD.name OR NEW.kind != OLD.kind
 OR NEW.price_cents != OLD.price_cents OR NEW.currency != OLD.currency
 OR NEW.duration_days != OLD.duration_days OR NEW.credits != OLD.credits
 OR NEW.entitlements != OLD.entitlements
BEGIN SELECT RAISE(ABORT, 'create a new plan version'); END;
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  idempotency_key TEXT NOT NULL, plan_id TEXT NOT NULL REFERENCES plans(id),
  snapshot TEXT NOT NULL, channel TEXT NOT NULL, status TEXT NOT NULL,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, checkout TEXT,
  UNIQUE(user_id, idempotency_key)
);
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
  channel TEXT NOT NULL, transaction_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL, currency TEXT NOT NULL, paid_at INTEGER NOT NULL,
  refund_reference TEXT UNIQUE, UNIQUE(channel, transaction_id)
);
CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id), plan_id TEXT NOT NULL,
  name TEXT NOT NULL, starts_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  entitlements TEXT NOT NULL, revoked_at INTEGER
);
CREATE TABLE IF NOT EXISTS credit_lots (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
  starts_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ledger_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES users(id),
  lot_id TEXT NOT NULL REFERENCES credit_lots(id), order_id TEXT NOT NULL REFERENCES orders(id),
  kind TEXT NOT NULL, amount INTEGER NOT NULL, reference TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS ledger_no_update BEFORE UPDATE ON ledger_entries
BEGIN SELECT RAISE(ABORT, 'ledger is append only'); END;
CREATE TRIGGER IF NOT EXISTS ledger_no_delete BEFORE DELETE ON ledger_entries
BEGIN SELECT RAISE(ABORT, 'ledger is append only'); END;
CREATE TRIGGER IF NOT EXISTS order_snapshot_immutable BEFORE UPDATE ON orders
WHEN NEW.snapshot != OLD.snapshot OR NEW.plan_id != OLD.plan_id OR NEW.user_id != OLD.user_id
 OR NEW.channel != OLD.channel OR NEW.idempotency_key != OLD.idempotency_key
BEGIN SELECT RAISE(ABORT, 'order snapshot is immutable'); END;
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL,
  kind TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(user_id, id)
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id TEXT NOT NULL REFERENCES users(id),
  action TEXT NOT NULL, target TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS orders_user ON orders(user_id, created_at);
CREATE INDEX IF NOT EXISTS ledger_user ON ledger_entries(user_id, id);
CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY, value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS prompt_groups (
  id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL,
  created_at INTEGER NOT NULL, PRIMARY KEY(user_id, id)
);
