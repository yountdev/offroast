-- Demo-only preview of plans/07-pricing.md. Not a migration: the real schema lands as 0014_pricing.sql.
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

INSERT INTO sellers (id, name) VALUES
  (1, 'Shoebox'), (2, 'H&S'), (3, 'Airworks'), (4, 'Hydrangea'), (5, 'Sey'), (6, 'Onyx'), (7, 'Moonwake'),
  (8, 'Rogue Wave'), (9, 'Black & White'), (10, 'Flower Child'), (11, 'Tim Wendelboe'), (12, 'La Cabra'), (13, 'Heart');

INSERT INTO subscriptions (id, seller_id, bags_per_box, price_cents, shipping_cents, tax_cents, active) VALUES
  (1, 1, 3, 6600, 0, 0, 1),
  (2, 2, 3, 7200, 800, 0, 1),
  (3, 3, 4, 8400, 600, 0, 1);

INSERT INTO orders (id, seller_id, subscription_id, ordered_on, items_cents, shipping_cents, tax_cents, discount_cents, total_cents, note) VALUES
  (1, 3, 3, '2026-11-01', NULL, 600, 0, 0, 8400, NULL),
  (2, 3, 3, '2026-12-01', NULL, 600, 0, 0, 9000, 'Box price went up this month.'),
  (3, 2, 2, '2026-09-14', NULL, 800, 0, 0, 8000, NULL),
  (4, 1, 1, '2026-12-01', NULL, 0, 0, 0, 6600, NULL),
  (5, 1, 1, '2026-05-11', NULL, 0, 0, 0, 6600, NULL),
  (6, 4, NULL, '2026-10-12', 6900, 900, 0, 0, 7800, NULL),
  (7, 5, NULL, '2026-11-30', 3200, 1000, 0, 0, 4200, NULL),
  (8, 6, NULL, '2026-09-28', 4800, 0, 290, 0, 5090, NULL),
  (9, 7, NULL, '2026-11-30', 2600, 700, 0, 0, 3300, NULL),
  (10, 8, NULL, '2026-11-02', 6500, 800, 0, 500, 6800, 'Used a $5 newsletter code.'),
  (11, 9, NULL, '2026-11-16', 3600, 600, 0, 0, 4200, NULL),
  (12, 10, NULL, '2026-11-30', 2400, 700, 0, 0, 3100, NULL),
  (13, 11, NULL, '2026-10-26', 2650, 1500, 0, 0, 4150, 'Charged in NOK; this is what the card showed.'),
  (14, 12, NULL, '2026-09-14', 4200, 1600, 0, 0, 5800, NULL),
  (15, 4, NULL, '2026-11-23', 2600, 900, 0, 0, 3500, NULL),
  (16, 13, NULL, '2026-09-07', 1900, 0, 0, 0, 1900, NULL),
  (17, 5, NULL, '2026-06-08', 3000, 1000, 0, 0, 4000, NULL),
  (18, 4, NULL, '2026-03-06', 3800, 900, 0, 0, 4700, NULL),
  (19, 12, NULL, '2026-01-08', 2900, 1600, 0, 0, 4500, NULL),
  (20, 6, NULL, '2026-01-23', 2600, 0, 160, 0, 2760, NULL);

UPDATE bags SET order_id = 1 WHERE id IN (53, 63, 64, 82);
UPDATE bags SET order_id = 2 WHERE id IN (65, 20);
UPDATE bags SET order_id = 3 WHERE id IN (18, 19, 62);
UPDATE bags SET order_id = 4 WHERE id = 61;
UPDATE bags SET order_id = 5 WHERE id IN (60, 16, 17);
UPDATE bags SET order_id = 6, item_cents = 4500 WHERE id = 4;
UPDATE bags SET order_id = 6, item_cents = 2400 WHERE id = 8;
UPDATE bags SET order_id = 7, item_cents = 3200 WHERE id = 14;
UPDATE bags SET order_id = 8, item_cents = 4800 WHERE id = 40;
UPDATE bags SET order_id = 9, item_cents = 2600 WHERE id = 31;
UPDATE bags SET order_id = 10, item_cents = 2500 WHERE id = 36;
UPDATE bags SET order_id = 10, item_cents = 4000 WHERE id = 35;
UPDATE bags SET order_id = 11, item_cents = 3600 WHERE id = 67;
UPDATE bags SET order_id = 12, item_cents = 2400 WHERE id = 26;
UPDATE bags SET order_id = 13, item_cents = 2650 WHERE id = 43;
UPDATE bags SET order_id = 14, item_cents = 4200 WHERE id = 49;
UPDATE bags SET order_id = 15, item_cents = 2600 WHERE id = 5;
UPDATE bags SET order_id = 16, item_cents = 1900 WHERE id = 71;
UPDATE bags SET order_id = 17, item_cents = 3000 WHERE id = 11;
UPDATE bags SET order_id = 18, item_cents = 3800 WHERE id = 2;
UPDATE bags SET order_id = 19, item_cents = 2900 WHERE id = 47;
UPDATE bags SET order_id = 20, item_cents = 2600 WHERE id = 37;
