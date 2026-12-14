-- Groundwork for offline sync (GET /api/v1/changes). Every synced table gets changed_at, kept by triggers,
-- and deletes leave a tombstone. Triggers stay on one line each so test/helpers/d1.ts can split this file.
CREATE TABLE tombstones (
  tbl        TEXT NOT NULL,
  row_key    TEXT NOT NULL,
  deleted_at TEXT NOT NULL,
  PRIMARY KEY (tbl, row_key)
);
CREATE INDEX tombstones_deleted ON tombstones(deleted_at);

ALTER TABLE bags ADD COLUMN changed_at TEXT;
UPDATE bags SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
CREATE INDEX bags_changed ON bags(changed_at);
CREATE TRIGGER bags_sync_insert AFTER INSERT ON bags BEGIN UPDATE bags SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; DELETE FROM tombstones WHERE tbl = 'bags' AND row_key = CAST(NEW.id AS TEXT); END;
CREATE TRIGGER bags_sync_update AFTER UPDATE ON bags WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE bags SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
CREATE TRIGGER bags_sync_delete AFTER DELETE ON bags BEGIN INSERT OR REPLACE INTO tombstones (tbl, row_key, deleted_at) VALUES ('bags', CAST(OLD.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;

ALTER TABLE freezes ADD COLUMN changed_at TEXT;
UPDATE freezes SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
CREATE INDEX freezes_changed ON freezes(changed_at);
CREATE TRIGGER freezes_sync_insert AFTER INSERT ON freezes BEGIN UPDATE freezes SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; DELETE FROM tombstones WHERE tbl = 'freezes' AND row_key = CAST(NEW.id AS TEXT); END;
CREATE TRIGGER freezes_sync_update AFTER UPDATE ON freezes WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE freezes SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
CREATE TRIGGER freezes_sync_delete AFTER DELETE ON freezes BEGIN INSERT OR REPLACE INTO tombstones (tbl, row_key, deleted_at) VALUES ('freezes', CAST(OLD.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;

ALTER TABLE bag_tags ADD COLUMN changed_at TEXT;
UPDATE bag_tags SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
CREATE INDEX bag_tags_changed ON bag_tags(changed_at);
CREATE TRIGGER bag_tags_sync_insert AFTER INSERT ON bag_tags BEGIN UPDATE bag_tags SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; DELETE FROM tombstones WHERE tbl = 'bag_tags' AND row_key = NEW.bag_id || ':' || NEW.tag_id; END;
CREATE TRIGGER bag_tags_sync_update AFTER UPDATE ON bag_tags WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE bag_tags SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
CREATE TRIGGER bag_tags_sync_delete AFTER DELETE ON bag_tags BEGIN INSERT OR REPLACE INTO tombstones (tbl, row_key, deleted_at) VALUES ('bag_tags', OLD.bag_id || ':' || OLD.tag_id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;

ALTER TABLE tags ADD COLUMN changed_at TEXT;
UPDATE tags SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
CREATE INDEX tags_changed ON tags(changed_at);
CREATE TRIGGER tags_sync_insert AFTER INSERT ON tags BEGIN UPDATE tags SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; DELETE FROM tombstones WHERE tbl = 'tags' AND row_key = CAST(NEW.id AS TEXT); END;
CREATE TRIGGER tags_sync_update AFTER UPDATE ON tags WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE tags SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
CREATE TRIGGER tags_sync_delete AFTER DELETE ON tags BEGIN INSERT OR REPLACE INTO tombstones (tbl, row_key, deleted_at) VALUES ('tags', CAST(OLD.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;

ALTER TABLE roasters ADD COLUMN changed_at TEXT;
UPDATE roasters SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
CREATE INDEX roasters_changed ON roasters(changed_at);
CREATE TRIGGER roasters_sync_insert AFTER INSERT ON roasters BEGIN UPDATE roasters SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; DELETE FROM tombstones WHERE tbl = 'roasters' AND row_key = CAST(NEW.id AS TEXT); END;
CREATE TRIGGER roasters_sync_update AFTER UPDATE ON roasters WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE roasters SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
CREATE TRIGGER roasters_sync_delete AFTER DELETE ON roasters BEGIN INSERT OR REPLACE INTO tombstones (tbl, row_key, deleted_at) VALUES ('roasters', CAST(OLD.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;

ALTER TABLE origins ADD COLUMN changed_at TEXT;
UPDATE origins SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
CREATE INDEX origins_changed ON origins(changed_at);
CREATE TRIGGER origins_sync_insert AFTER INSERT ON origins BEGIN UPDATE origins SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; DELETE FROM tombstones WHERE tbl = 'origins' AND row_key = CAST(NEW.id AS TEXT); END;
CREATE TRIGGER origins_sync_update AFTER UPDATE ON origins WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE origins SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
CREATE TRIGGER origins_sync_delete AFTER DELETE ON origins BEGIN INSERT OR REPLACE INTO tombstones (tbl, row_key, deleted_at) VALUES ('origins', CAST(OLD.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;

ALTER TABLE sellers ADD COLUMN changed_at TEXT;
UPDATE sellers SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
CREATE INDEX sellers_changed ON sellers(changed_at);
CREATE TRIGGER sellers_sync_insert AFTER INSERT ON sellers BEGIN UPDATE sellers SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; DELETE FROM tombstones WHERE tbl = 'sellers' AND row_key = CAST(NEW.id AS TEXT); END;
CREATE TRIGGER sellers_sync_update AFTER UPDATE ON sellers WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE sellers SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
CREATE TRIGGER sellers_sync_delete AFTER DELETE ON sellers BEGIN INSERT OR REPLACE INTO tombstones (tbl, row_key, deleted_at) VALUES ('sellers', CAST(OLD.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;

ALTER TABLE subscriptions ADD COLUMN changed_at TEXT;
UPDATE subscriptions SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
CREATE INDEX subscriptions_changed ON subscriptions(changed_at);
CREATE TRIGGER subscriptions_sync_insert AFTER INSERT ON subscriptions BEGIN UPDATE subscriptions SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; DELETE FROM tombstones WHERE tbl = 'subscriptions' AND row_key = CAST(NEW.id AS TEXT); END;
CREATE TRIGGER subscriptions_sync_update AFTER UPDATE ON subscriptions WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE subscriptions SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
CREATE TRIGGER subscriptions_sync_delete AFTER DELETE ON subscriptions BEGIN INSERT OR REPLACE INTO tombstones (tbl, row_key, deleted_at) VALUES ('subscriptions', CAST(OLD.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;

ALTER TABLE orders ADD COLUMN changed_at TEXT;
UPDATE orders SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
CREATE INDEX orders_changed ON orders(changed_at);
CREATE TRIGGER orders_sync_insert AFTER INSERT ON orders BEGIN UPDATE orders SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; DELETE FROM tombstones WHERE tbl = 'orders' AND row_key = CAST(NEW.id AS TEXT); END;
CREATE TRIGGER orders_sync_update AFTER UPDATE ON orders WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE orders SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
CREATE TRIGGER orders_sync_delete AFTER DELETE ON orders BEGIN INSERT OR REPLACE INTO tombstones (tbl, row_key, deleted_at) VALUES ('orders', CAST(OLD.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;

ALTER TABLE settings ADD COLUMN changed_at TEXT;
UPDATE settings SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
CREATE INDEX settings_changed ON settings(changed_at);
CREATE TRIGGER settings_sync_insert AFTER INSERT ON settings BEGIN UPDATE settings SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; DELETE FROM tombstones WHERE tbl = 'settings' AND row_key = NEW.key; END;
CREATE TRIGGER settings_sync_update AFTER UPDATE ON settings WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE settings SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
CREATE TRIGGER settings_sync_delete AFTER DELETE ON settings BEGIN INSERT OR REPLACE INTO tombstones (tbl, row_key, deleted_at) VALUES ('settings', OLD.key, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;
