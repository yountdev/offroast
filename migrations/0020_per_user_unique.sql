-- Names are unique per user, every row needs an owner, and deletes remember whose row it was.
-- SQLite can't change constraints in place, so the lookup tables are rebuilt. Dropping a table deletes its rows first,
-- which would cascade into bag_tags, so everything pointing at them is detached and then put back.
-- Triggers stay on one line each so test/helpers/d1.ts can split this file.
UPDATE roasters SET user_id = 1 WHERE user_id IS NULL;
UPDATE origins SET user_id = 1 WHERE user_id IS NULL;
UPDATE sellers SET user_id = 1 WHERE user_id IS NULL;
UPDATE tags SET user_id = 1 WHERE user_id IS NULL;
UPDATE subscriptions SET user_id = 1 WHERE user_id IS NULL;
UPDATE orders SET user_id = 1 WHERE user_id IS NULL;
UPDATE bags SET user_id = 1 WHERE user_id IS NULL;
UPDATE freezes SET user_id = 1 WHERE user_id IS NULL;
UPDATE bag_tags SET user_id = 1 WHERE user_id IS NULL;
UPDATE settings SET user_id = 1 WHERE user_id IS NULL;
UPDATE notifications_sent SET user_id = 1 WHERE user_id IS NULL;

DROP TRIGGER subscriptions_sync_insert;
DROP TRIGGER subscriptions_sync_update;
DROP TRIGGER subscriptions_sync_delete;
DROP TRIGGER orders_sync_insert;
DROP TRIGGER orders_sync_update;
DROP TRIGGER orders_sync_delete;
DROP TRIGGER bags_sync_insert;
DROP TRIGGER bags_sync_update;
DROP TRIGGER bags_sync_delete;
DROP TRIGGER freezes_sync_insert;
DROP TRIGGER freezes_sync_update;
DROP TRIGGER freezes_sync_delete;
DROP TRIGGER bag_tags_sync_insert;
DROP TRIGGER bag_tags_sync_update;
DROP TRIGGER bag_tags_sync_delete;
DROP TRIGGER roasters_sync_insert;
DROP TRIGGER roasters_sync_update;
DROP TRIGGER roasters_sync_delete;
DROP TRIGGER origins_sync_insert;
DROP TRIGGER origins_sync_update;
DROP TRIGGER origins_sync_delete;
DROP TRIGGER sellers_sync_insert;
DROP TRIGGER sellers_sync_update;
DROP TRIGGER sellers_sync_delete;
DROP TRIGGER tags_sync_insert;
DROP TRIGGER tags_sync_update;
DROP TRIGGER tags_sync_delete;
DROP TRIGGER settings_sync_insert;
DROP TRIGGER settings_sync_update;
DROP TRIGGER settings_sync_delete;
DROP TRIGGER bags_owner_insert;
DROP TRIGGER bags_owner_update;
DROP TRIGGER freezes_owner_insert;
DROP TRIGGER freezes_owner_update;
DROP TRIGGER bag_tags_owner_insert;
DROP TRIGGER bag_tags_owner_update;
DROP TRIGGER notifications_sent_owner_insert;
DROP TRIGGER notifications_sent_owner_update;
DROP TRIGGER orders_owner_insert;
DROP TRIGGER orders_owner_update;
DROP TRIGGER subscriptions_owner_insert;
DROP TRIGGER subscriptions_owner_update;

-- The owner is part of the key: SQLite can give one user's deleted id to another user's new row.
CREATE TABLE old_tombstones AS SELECT * FROM tombstones;
DROP TABLE tombstones;
CREATE TABLE tombstones (
  user_id    INTEGER NOT NULL REFERENCES users(id),
  tbl        TEXT NOT NULL,
  row_key    TEXT NOT NULL,
  deleted_at TEXT NOT NULL,
  PRIMARY KEY (user_id, tbl, row_key)
);
INSERT INTO tombstones (user_id, tbl, row_key, deleted_at) SELECT 1, tbl, row_key, deleted_at FROM old_tombstones;
DROP TABLE old_tombstones;
CREATE INDEX tombstones_deleted ON tombstones(deleted_at);
CREATE INDEX tombstones_user ON tombstones(user_id, deleted_at);

CREATE TABLE old_roasters AS SELECT * FROM roasters;
CREATE TABLE old_origins AS SELECT * FROM origins;
CREATE TABLE old_sellers AS SELECT * FROM sellers;
CREATE TABLE old_tags AS SELECT * FROM tags;
CREATE TABLE old_settings AS SELECT * FROM settings;
CREATE TABLE old_bag_tags AS SELECT * FROM bag_tags;
CREATE TABLE old_subscriptions AS SELECT * FROM subscriptions;
CREATE TABLE old_orders AS SELECT id, seller_id, subscription_id FROM orders;
CREATE TABLE old_bags AS SELECT id, roaster_id, origin_id FROM bags;
DELETE FROM bag_tags;
UPDATE bags SET roaster_id = NULL, origin_id = NULL;
UPDATE orders SET seller_id = NULL, subscription_id = NULL;
DELETE FROM subscriptions;

DROP TABLE roasters;
CREATE TABLE roasters (
  id            INTEGER PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id),
  name          TEXT NOT NULL COLLATE NOCASE,
  rest_min_days INTEGER CHECK (rest_min_days BETWEEN 0 AND 365),
  changed_at    TEXT,
  UNIQUE (user_id, name)
);
INSERT INTO roasters (id, user_id, name, rest_min_days, changed_at) SELECT id, user_id, name, rest_min_days, changed_at FROM old_roasters;
CREATE INDEX roasters_user ON roasters(user_id, changed_at);

DROP TABLE origins;
CREATE TABLE origins (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  name       TEXT NOT NULL COLLATE NOCASE,
  changed_at TEXT,
  UNIQUE (user_id, name)
);
INSERT INTO origins (id, user_id, name, changed_at) SELECT id, user_id, name, changed_at FROM old_origins;
CREATE INDEX origins_user ON origins(user_id, changed_at);

DROP TABLE sellers;
CREATE TABLE sellers (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  name       TEXT NOT NULL COLLATE NOCASE,
  changed_at TEXT,
  UNIQUE (user_id, name)
);
INSERT INTO sellers (id, user_id, name, changed_at) SELECT id, user_id, name, changed_at FROM old_sellers;
CREATE INDEX sellers_user ON sellers(user_id, changed_at);

DROP TABLE tags;
CREATE TABLE tags (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  kind       TEXT NOT NULL CHECK (kind IN ('processing','varietal','tasting_note')),
  name       TEXT NOT NULL COLLATE NOCASE,
  family     TEXT CHECK (family IN ('red','purple','pink','yellow','orange','green','blue','brown')),
  changed_at TEXT,
  UNIQUE (user_id, kind, name)
);
INSERT INTO tags (id, user_id, kind, name, family, changed_at) SELECT id, user_id, kind, name, family, changed_at FROM old_tags;
CREATE INDEX tags_user ON tags(user_id, changed_at);

DROP TABLE settings;
CREATE TABLE settings (
  user_id    INTEGER NOT NULL REFERENCES users(id),
  key        TEXT NOT NULL,
  value      TEXT NOT NULL,
  changed_at TEXT,
  PRIMARY KEY (user_id, key)
);
INSERT INTO settings (user_id, key, value, changed_at) SELECT user_id, key, value, changed_at FROM old_settings;
CREATE INDEX settings_user ON settings(user_id, changed_at);

INSERT INTO subscriptions (id, user_id, seller_id, name, bags_per_box, price_cents, shipping_cents, tax_cents, active, ended, changed_at) SELECT id, user_id, seller_id, name, bags_per_box, price_cents, shipping_cents, tax_cents, active, ended, changed_at FROM old_subscriptions;
UPDATE orders SET (seller_id, subscription_id) = (SELECT seller_id, subscription_id FROM old_orders WHERE old_orders.id = orders.id);
UPDATE bags SET (roaster_id, origin_id) = (SELECT roaster_id, origin_id FROM old_bags WHERE old_bags.id = bags.id);
INSERT INTO bag_tags (user_id, bag_id, tag_id, changed_at) SELECT user_id, bag_id, tag_id, changed_at FROM old_bag_tags;
DROP TABLE old_roasters;
DROP TABLE old_origins;
DROP TABLE old_sellers;
DROP TABLE old_tags;
DROP TABLE old_settings;
DROP TABLE old_bag_tags;
DROP TABLE old_subscriptions;
DROP TABLE old_orders;
DROP TABLE old_bags;

-- The same sync triggers as 0016, with the owner on each tombstone.
CREATE TRIGGER subscriptions_sync_insert AFTER INSERT ON subscriptions BEGIN UPDATE subscriptions SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; DELETE FROM tombstones WHERE user_id = NEW.user_id AND tbl = 'subscriptions' AND row_key = CAST(NEW.id AS TEXT); END;
CREATE TRIGGER subscriptions_sync_update AFTER UPDATE ON subscriptions WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE subscriptions SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
CREATE TRIGGER subscriptions_sync_delete AFTER DELETE ON subscriptions BEGIN INSERT OR REPLACE INTO tombstones (user_id, tbl, row_key, deleted_at) VALUES (OLD.user_id, 'subscriptions', CAST(OLD.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;
CREATE TRIGGER orders_sync_insert AFTER INSERT ON orders BEGIN UPDATE orders SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; DELETE FROM tombstones WHERE user_id = NEW.user_id AND tbl = 'orders' AND row_key = CAST(NEW.id AS TEXT); END;
CREATE TRIGGER orders_sync_update AFTER UPDATE ON orders WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE orders SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
CREATE TRIGGER orders_sync_delete AFTER DELETE ON orders BEGIN INSERT OR REPLACE INTO tombstones (user_id, tbl, row_key, deleted_at) VALUES (OLD.user_id, 'orders', CAST(OLD.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;
CREATE TRIGGER bags_sync_insert AFTER INSERT ON bags BEGIN UPDATE bags SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; DELETE FROM tombstones WHERE user_id = NEW.user_id AND tbl = 'bags' AND row_key = CAST(NEW.id AS TEXT); END;
CREATE TRIGGER bags_sync_update AFTER UPDATE ON bags WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE bags SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
CREATE TRIGGER bags_sync_delete AFTER DELETE ON bags BEGIN INSERT OR REPLACE INTO tombstones (user_id, tbl, row_key, deleted_at) VALUES (OLD.user_id, 'bags', CAST(OLD.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;
CREATE TRIGGER freezes_sync_insert AFTER INSERT ON freezes BEGIN UPDATE freezes SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; DELETE FROM tombstones WHERE user_id = NEW.user_id AND tbl = 'freezes' AND row_key = CAST(NEW.id AS TEXT); END;
CREATE TRIGGER freezes_sync_update AFTER UPDATE ON freezes WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE freezes SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
CREATE TRIGGER freezes_sync_delete AFTER DELETE ON freezes BEGIN INSERT OR REPLACE INTO tombstones (user_id, tbl, row_key, deleted_at) VALUES (OLD.user_id, 'freezes', CAST(OLD.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;
CREATE TRIGGER bag_tags_sync_insert AFTER INSERT ON bag_tags BEGIN UPDATE bag_tags SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; DELETE FROM tombstones WHERE user_id = NEW.user_id AND tbl = 'bag_tags' AND row_key = NEW.bag_id || ':' || NEW.tag_id; END;
CREATE TRIGGER bag_tags_sync_update AFTER UPDATE ON bag_tags WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE bag_tags SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
CREATE TRIGGER bag_tags_sync_delete AFTER DELETE ON bag_tags BEGIN INSERT OR REPLACE INTO tombstones (user_id, tbl, row_key, deleted_at) VALUES (OLD.user_id, 'bag_tags', OLD.bag_id || ':' || OLD.tag_id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;
CREATE TRIGGER roasters_sync_insert AFTER INSERT ON roasters BEGIN UPDATE roasters SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; DELETE FROM tombstones WHERE user_id = NEW.user_id AND tbl = 'roasters' AND row_key = CAST(NEW.id AS TEXT); END;
CREATE TRIGGER roasters_sync_update AFTER UPDATE ON roasters WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE roasters SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
CREATE TRIGGER roasters_sync_delete AFTER DELETE ON roasters BEGIN INSERT OR REPLACE INTO tombstones (user_id, tbl, row_key, deleted_at) VALUES (OLD.user_id, 'roasters', CAST(OLD.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;
CREATE TRIGGER origins_sync_insert AFTER INSERT ON origins BEGIN UPDATE origins SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; DELETE FROM tombstones WHERE user_id = NEW.user_id AND tbl = 'origins' AND row_key = CAST(NEW.id AS TEXT); END;
CREATE TRIGGER origins_sync_update AFTER UPDATE ON origins WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE origins SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
CREATE TRIGGER origins_sync_delete AFTER DELETE ON origins BEGIN INSERT OR REPLACE INTO tombstones (user_id, tbl, row_key, deleted_at) VALUES (OLD.user_id, 'origins', CAST(OLD.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;
CREATE TRIGGER sellers_sync_insert AFTER INSERT ON sellers BEGIN UPDATE sellers SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; DELETE FROM tombstones WHERE user_id = NEW.user_id AND tbl = 'sellers' AND row_key = CAST(NEW.id AS TEXT); END;
CREATE TRIGGER sellers_sync_update AFTER UPDATE ON sellers WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE sellers SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
CREATE TRIGGER sellers_sync_delete AFTER DELETE ON sellers BEGIN INSERT OR REPLACE INTO tombstones (user_id, tbl, row_key, deleted_at) VALUES (OLD.user_id, 'sellers', CAST(OLD.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;
CREATE TRIGGER tags_sync_insert AFTER INSERT ON tags BEGIN UPDATE tags SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; DELETE FROM tombstones WHERE user_id = NEW.user_id AND tbl = 'tags' AND row_key = CAST(NEW.id AS TEXT); END;
CREATE TRIGGER tags_sync_update AFTER UPDATE ON tags WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE tags SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
CREATE TRIGGER tags_sync_delete AFTER DELETE ON tags BEGIN INSERT OR REPLACE INTO tombstones (user_id, tbl, row_key, deleted_at) VALUES (OLD.user_id, 'tags', CAST(OLD.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;
CREATE TRIGGER settings_sync_insert AFTER INSERT ON settings BEGIN UPDATE settings SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; DELETE FROM tombstones WHERE user_id = NEW.user_id AND tbl = 'settings' AND row_key = NEW.key; END;
CREATE TRIGGER settings_sync_update AFTER UPDATE ON settings WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE settings SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
CREATE TRIGGER settings_sync_delete AFTER DELETE ON settings BEGIN INSERT OR REPLACE INTO tombstones (user_id, tbl, row_key, deleted_at) VALUES (OLD.user_id, 'settings', OLD.key, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;

-- A row needs an owner and can't point at another user's row.
CREATE TRIGGER bags_owner_insert BEFORE INSERT ON bags WHEN NEW.user_id IS NULL OR EXISTS (SELECT 1 FROM roasters WHERE id = NEW.roaster_id AND user_id <> NEW.user_id) OR EXISTS (SELECT 1 FROM origins WHERE id = NEW.origin_id AND user_id <> NEW.user_id) OR EXISTS (SELECT 1 FROM orders WHERE id = NEW.order_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER bags_owner_update BEFORE UPDATE OF user_id, roaster_id, origin_id, order_id ON bags WHEN NEW.user_id IS NULL OR EXISTS (SELECT 1 FROM roasters WHERE id = NEW.roaster_id AND user_id <> NEW.user_id) OR EXISTS (SELECT 1 FROM origins WHERE id = NEW.origin_id AND user_id <> NEW.user_id) OR EXISTS (SELECT 1 FROM orders WHERE id = NEW.order_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER freezes_owner_insert BEFORE INSERT ON freezes WHEN NEW.user_id IS NULL OR EXISTS (SELECT 1 FROM bags WHERE id = NEW.bag_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER freezes_owner_update BEFORE UPDATE OF user_id, bag_id ON freezes WHEN NEW.user_id IS NULL OR EXISTS (SELECT 1 FROM bags WHERE id = NEW.bag_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER bag_tags_owner_insert BEFORE INSERT ON bag_tags WHEN NEW.user_id IS NULL OR EXISTS (SELECT 1 FROM bags WHERE id = NEW.bag_id AND user_id <> NEW.user_id) OR EXISTS (SELECT 1 FROM tags WHERE id = NEW.tag_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER bag_tags_owner_update BEFORE UPDATE OF user_id, bag_id, tag_id ON bag_tags WHEN NEW.user_id IS NULL OR EXISTS (SELECT 1 FROM bags WHERE id = NEW.bag_id AND user_id <> NEW.user_id) OR EXISTS (SELECT 1 FROM tags WHERE id = NEW.tag_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER notifications_sent_owner_insert BEFORE INSERT ON notifications_sent WHEN NEW.user_id IS NULL OR EXISTS (SELECT 1 FROM bags WHERE id = NEW.bag_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER notifications_sent_owner_update BEFORE UPDATE OF user_id, bag_id ON notifications_sent WHEN NEW.user_id IS NULL OR EXISTS (SELECT 1 FROM bags WHERE id = NEW.bag_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER orders_owner_insert BEFORE INSERT ON orders WHEN NEW.user_id IS NULL OR EXISTS (SELECT 1 FROM sellers WHERE id = NEW.seller_id AND user_id <> NEW.user_id) OR EXISTS (SELECT 1 FROM subscriptions WHERE id = NEW.subscription_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER orders_owner_update BEFORE UPDATE OF user_id, seller_id, subscription_id ON orders WHEN NEW.user_id IS NULL OR EXISTS (SELECT 1 FROM sellers WHERE id = NEW.seller_id AND user_id <> NEW.user_id) OR EXISTS (SELECT 1 FROM subscriptions WHERE id = NEW.subscription_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER subscriptions_owner_insert BEFORE INSERT ON subscriptions WHEN NEW.user_id IS NULL OR EXISTS (SELECT 1 FROM sellers WHERE id = NEW.seller_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER subscriptions_owner_update BEFORE UPDATE OF user_id, seller_id ON subscriptions WHEN NEW.user_id IS NULL OR EXISTS (SELECT 1 FROM sellers WHERE id = NEW.seller_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
