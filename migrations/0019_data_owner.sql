-- Every data row gets an owner. Null is still allowed, so the code from before this migration keeps working.
-- Triggers stay on one line each so test/helpers/d1.ts can split this file.
ALTER TABLE roasters ADD COLUMN user_id INTEGER REFERENCES users(id);
UPDATE roasters SET user_id = 1;
CREATE INDEX roasters_user ON roasters(user_id, changed_at);

ALTER TABLE origins ADD COLUMN user_id INTEGER REFERENCES users(id);
UPDATE origins SET user_id = 1;
CREATE INDEX origins_user ON origins(user_id, changed_at);

ALTER TABLE sellers ADD COLUMN user_id INTEGER REFERENCES users(id);
UPDATE sellers SET user_id = 1;
CREATE INDEX sellers_user ON sellers(user_id, changed_at);

ALTER TABLE tags ADD COLUMN user_id INTEGER REFERENCES users(id);
UPDATE tags SET user_id = 1;
CREATE INDEX tags_user ON tags(user_id, changed_at);

ALTER TABLE subscriptions ADD COLUMN user_id INTEGER REFERENCES users(id);
UPDATE subscriptions SET user_id = 1;
CREATE INDEX subscriptions_user ON subscriptions(user_id, changed_at);

ALTER TABLE orders ADD COLUMN user_id INTEGER REFERENCES users(id);
UPDATE orders SET user_id = 1;
CREATE INDEX orders_user ON orders(user_id, changed_at);

ALTER TABLE bags ADD COLUMN user_id INTEGER REFERENCES users(id);
UPDATE bags SET user_id = 1;
CREATE INDEX bags_user ON bags(user_id, changed_at);

ALTER TABLE freezes ADD COLUMN user_id INTEGER REFERENCES users(id);
UPDATE freezes SET user_id = 1;
CREATE INDEX freezes_user ON freezes(user_id, changed_at);

ALTER TABLE bag_tags ADD COLUMN user_id INTEGER REFERENCES users(id);
UPDATE bag_tags SET user_id = 1;
CREATE INDEX bag_tags_user ON bag_tags(user_id, changed_at);

ALTER TABLE settings ADD COLUMN user_id INTEGER REFERENCES users(id);
UPDATE settings SET user_id = 1;
CREATE INDEX settings_user ON settings(user_id, changed_at);

ALTER TABLE notifications_sent ADD COLUMN user_id INTEGER REFERENCES users(id);
UPDATE notifications_sent SET user_id = 1;
CREATE INDEX notifications_sent_user ON notifications_sent(user_id);

CREATE INDEX bags_user_state ON bags(user_id, state);
ALTER TABLE bags ADD COLUMN deleted_at TEXT;

-- A row can't point at another user's row.
CREATE TRIGGER bags_owner_insert BEFORE INSERT ON bags WHEN EXISTS (SELECT 1 FROM roasters WHERE id = NEW.roaster_id AND user_id <> NEW.user_id) OR EXISTS (SELECT 1 FROM origins WHERE id = NEW.origin_id AND user_id <> NEW.user_id) OR EXISTS (SELECT 1 FROM orders WHERE id = NEW.order_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER bags_owner_update BEFORE UPDATE OF user_id, roaster_id, origin_id, order_id ON bags WHEN EXISTS (SELECT 1 FROM roasters WHERE id = NEW.roaster_id AND user_id <> NEW.user_id) OR EXISTS (SELECT 1 FROM origins WHERE id = NEW.origin_id AND user_id <> NEW.user_id) OR EXISTS (SELECT 1 FROM orders WHERE id = NEW.order_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER freezes_owner_insert BEFORE INSERT ON freezes WHEN EXISTS (SELECT 1 FROM bags WHERE id = NEW.bag_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER freezes_owner_update BEFORE UPDATE OF user_id, bag_id ON freezes WHEN EXISTS (SELECT 1 FROM bags WHERE id = NEW.bag_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER bag_tags_owner_insert BEFORE INSERT ON bag_tags WHEN EXISTS (SELECT 1 FROM bags WHERE id = NEW.bag_id AND user_id <> NEW.user_id) OR EXISTS (SELECT 1 FROM tags WHERE id = NEW.tag_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER bag_tags_owner_update BEFORE UPDATE OF user_id, bag_id, tag_id ON bag_tags WHEN EXISTS (SELECT 1 FROM bags WHERE id = NEW.bag_id AND user_id <> NEW.user_id) OR EXISTS (SELECT 1 FROM tags WHERE id = NEW.tag_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER notifications_sent_owner_insert BEFORE INSERT ON notifications_sent WHEN EXISTS (SELECT 1 FROM bags WHERE id = NEW.bag_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER notifications_sent_owner_update BEFORE UPDATE OF user_id, bag_id ON notifications_sent WHEN EXISTS (SELECT 1 FROM bags WHERE id = NEW.bag_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER orders_owner_insert BEFORE INSERT ON orders WHEN EXISTS (SELECT 1 FROM sellers WHERE id = NEW.seller_id AND user_id <> NEW.user_id) OR EXISTS (SELECT 1 FROM subscriptions WHERE id = NEW.subscription_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER orders_owner_update BEFORE UPDATE OF user_id, seller_id, subscription_id ON orders WHEN EXISTS (SELECT 1 FROM sellers WHERE id = NEW.seller_id AND user_id <> NEW.user_id) OR EXISTS (SELECT 1 FROM subscriptions WHERE id = NEW.subscription_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER subscriptions_owner_insert BEFORE INSERT ON subscriptions WHEN EXISTS (SELECT 1 FROM sellers WHERE id = NEW.seller_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER subscriptions_owner_update BEFORE UPDATE OF user_id, seller_id ON subscriptions WHEN EXISTS (SELECT 1 FROM sellers WHERE id = NEW.seller_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
