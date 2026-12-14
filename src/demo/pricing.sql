-- Price tracking for the demo (schema: migrations/0014_pricing.sql). Subscription prices are real
-- (from receipts, Dec 2026); there are no sample orders, so every bag starts without a price.
INSERT INTO settings (key, value) VALUES ('price_tracking', '1');

INSERT INTO sellers (id, name) VALUES (1, 'Shoebox'), (2, 'H&S'), (3, 'Airworks');

INSERT INTO subscriptions (id, seller_id, bags_per_box, price_cents, shipping_cents, tax_cents, active) VALUES
  (1, 1, 2, 3200, 0, 0, 1),
  (2, 2, 2, 3200, 0, 0, 1),
  (3, 3, 4, 6800, 0, 0, 1);
