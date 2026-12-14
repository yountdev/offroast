-- What each bag cost. Prices live on orders; a bag's cost is its share of its order (src/shared/cost.ts).
-- Off unless the price_tracking setting is on.
CREATE TABLE sellers (
  id   INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
);

CREATE TABLE subscriptions (
  id             INTEGER PRIMARY KEY,
  seller_id      INTEGER NOT NULL REFERENCES sellers(id),
  bags_per_box   INTEGER NOT NULL CHECK (bags_per_box > 0),
  price_cents    INTEGER NOT NULL CHECK (price_cents >= 0),
  shipping_cents INTEGER NOT NULL DEFAULT 0,
  tax_cents      INTEGER NOT NULL DEFAULT 0,
  active         INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE orders (
  id              INTEGER PRIMARY KEY,
  seller_id       INTEGER REFERENCES sellers(id),
  subscription_id INTEGER REFERENCES subscriptions(id),
  ordered_on      TEXT NOT NULL,
  items_cents     INTEGER,
  shipping_cents  INTEGER NOT NULL DEFAULT 0,
  tax_cents       INTEGER NOT NULL DEFAULT 0,
  discount_cents  INTEGER NOT NULL DEFAULT 0,
  total_cents     INTEGER NOT NULL CHECK (total_cents >= 0),
  note            TEXT
);

ALTER TABLE bags ADD COLUMN order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL;
ALTER TABLE bags ADD COLUMN item_cents INTEGER CHECK (item_cents >= 0);
CREATE INDEX bags_order ON bags(order_id);
CREATE INDEX orders_subscription ON orders(subscription_id);
