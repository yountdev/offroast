-- Sample orders and subscriptions for the demo (schema: migrations/0014_pricing.sql).
INSERT INTO settings (key, value) VALUES ('price_tracking', '1');

INSERT INTO sellers (id, name) VALUES
  (1, 'Shoebox'), (2, 'H&S'), (3, 'Airworks'), (4, 'Hydrangea'), (5, 'Sey'), (6, 'Onyx'), (7, 'Moonwake'),
  (8, 'Rogue Wave'), (9, 'Black & White'), (10, 'Flower Child'), (11, 'Tim Wendelboe'), (12, 'La Cabra'), (13, 'Heart');

INSERT INTO subscriptions (id, seller_id, bags_per_box, price_cents, shipping_cents, tax_cents, active) VALUES
  (1, 1, 2, 3200, 0, 0, 1),
  (2, 2, 2, 3200, 0, 0, 1),
  (3, 3, 4, 6800, 0, 0, 1);

INSERT INTO orders (id, seller_id, subscription_id, ordered_on, items_cents, shipping_cents, tax_cents, discount_cents, total_cents, note) VALUES
  (1, 3, 3, '2026-11-01', 6800, 0, 0, 0, 6800, 'Three-bag plan at $48 plus a $20 decaf add-on.'),
  (2, 3, 3, '2026-12-01', NULL, 0, 0, 0, 6800, NULL),
  (3, 2, 2, '2026-09-14', NULL, 0, 0, 0, 3200, NULL),
  (4, 1, 1, '2026-12-01', NULL, 0, 0, 0, 3200, NULL),
  (5, 2, 2, '2026-05-25', NULL, 0, 0, 0, 3200, NULL),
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

UPDATE bags SET order_id = 1, item_cents = 1600 WHERE id IN (63, 64, 82);
UPDATE bags SET order_id = 1, item_cents = 2000 WHERE id = 53;
UPDATE bags SET order_id = 2 WHERE id IN (65, 20);
UPDATE bags SET order_id = 3 WHERE id IN (18, 19);
UPDATE bags SET order_id = 4 WHERE id = 61;
UPDATE bags SET order_id = 5 WHERE id IN (16, 17);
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
