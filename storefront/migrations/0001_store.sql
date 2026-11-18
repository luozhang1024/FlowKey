PRAGMA foreign_keys = ON;
CREATE TABLE products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_cents INTEGER NOT NULL CHECK(price_cents > 0 AND price_cents <= 10000000),
  active INTEGER NOT NULL DEFAULT 0 CHECK(active IN (0,1)),
  created_at INTEGER NOT NULL
);
CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id),
  product_name TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
  currency TEXT NOT NULL DEFAULT 'CNY' CHECK(currency = 'CNY'),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','paid','expired')),
  payment_ref TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  paid_at INTEGER
);
CREATE INDEX orders_expiry ON orders(status,expires_at);
CREATE TABLE cards (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id),
  fingerprint TEXT NOT NULL UNIQUE,
  encrypted TEXT NOT NULL,
  order_id TEXT UNIQUE REFERENCES orders(id),
  sold INTEGER NOT NULL DEFAULT 0 CHECK(sold IN (0,1)),
  created_at INTEGER NOT NULL
);
CREATE INDEX cards_available ON cards(product_id,sold,order_id);
CREATE TRIGGER reserve_card AFTER INSERT ON orders BEGIN
  UPDATE cards SET order_id = NEW.id WHERE id = (
    SELECT id FROM cards WHERE product_id = NEW.product_id AND order_id IS NULL AND sold = 0 ORDER BY created_at,id LIMIT 1
  );
  SELECT CASE WHEN changes() != 1 THEN RAISE(ABORT,'OUT_OF_STOCK') END;
END;
CREATE TRIGGER deliver_card AFTER UPDATE OF status ON orders WHEN NEW.status = 'paid' AND OLD.status = 'pending' BEGIN
  SELECT CASE WHEN NEW.payment_ref IS NULL OR NEW.paid_at IS NULL THEN RAISE(ABORT,'INVALID_PAYMENT') END;
  UPDATE cards SET sold = 1 WHERE order_id = NEW.id AND sold = 0;
  SELECT CASE WHEN changes() != 1 THEN RAISE(ABORT,'MISSING_RESERVED_CARD') END;
END;
CREATE TRIGGER release_card AFTER UPDATE OF status ON orders WHEN NEW.status = 'expired' AND OLD.status = 'pending' BEGIN
  UPDATE cards SET order_id = NULL WHERE order_id = NEW.id AND sold = 0;
END;
CREATE TRIGGER keep_order_terminal BEFORE UPDATE OF status ON orders WHEN OLD.status != 'pending' AND NEW.status != OLD.status BEGIN
  SELECT RAISE(ABORT,'ORDER_ALREADY_FINAL');
END;
CREATE TABLE rate_limits (key TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires_at INTEGER NOT NULL);
