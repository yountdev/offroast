-- The app has always used New York time, so the owner keeps it. New accounts bring their own.
UPDATE users SET time_zone = 'America/New_York' WHERE id IN (0, 1) AND time_zone = 'America/Los_Angeles';

-- A deleted bag moves here for 30 days, with everything needed to put it back.
-- `bag_id` isn't unique: SQLite can give a deleted bag's id to a new one.
CREATE TABLE deleted_bags (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bag_id      INTEGER NOT NULL,
  bag         TEXT NOT NULL,
  image_key   TEXT,
  image_bytes INTEGER NOT NULL DEFAULT 0,
  deleted_at  TEXT NOT NULL
);
CREATE INDEX deleted_bags_user ON deleted_bags(user_id, deleted_at);
ALTER TABLE bags DROP COLUMN deleted_at;

-- Photo sizes, for the storage limit. Photos from before this count as 0.
ALTER TABLE bags ADD COLUMN image_bytes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users DROP COLUMN image_bytes;

-- Limits that only keep costs predictable. Upserts of a name that exists don't count.
CREATE TRIGGER bags_limit BEFORE INSERT ON bags WHEN (SELECT count(*) FROM bags WHERE user_id = NEW.user_id) >= 5000 BEGIN SELECT RAISE(ABORT, 'limit reached: 5,000 bags'); END;
CREATE TRIGGER tags_limit BEFORE INSERT ON tags WHEN (SELECT count(*) FROM tags WHERE user_id = NEW.user_id) >= 1000 AND NOT EXISTS (SELECT 1 FROM tags WHERE user_id = NEW.user_id AND kind = NEW.kind AND name = NEW.name) BEGIN SELECT RAISE(ABORT, 'limit reached: 1,000 tags'); END;
CREATE TRIGGER roasters_limit BEFORE INSERT ON roasters WHEN (SELECT count(*) FROM roasters WHERE user_id = NEW.user_id) >= 1000 AND NOT EXISTS (SELECT 1 FROM roasters WHERE user_id = NEW.user_id AND name = NEW.name) BEGIN SELECT RAISE(ABORT, 'limit reached: 1,000 roasters'); END;
CREATE TRIGGER origins_limit BEFORE INSERT ON origins WHEN (SELECT count(*) FROM origins WHERE user_id = NEW.user_id) >= 1000 AND NOT EXISTS (SELECT 1 FROM origins WHERE user_id = NEW.user_id AND name = NEW.name) BEGIN SELECT RAISE(ABORT, 'limit reached: 1,000 origins'); END;
CREATE TRIGGER orders_limit BEFORE INSERT ON orders WHEN (SELECT count(*) FROM orders WHERE user_id = NEW.user_id) >= 5000 BEGIN SELECT RAISE(ABORT, 'limit reached: 5,000 orders'); END;

-- Who asked to change their email. A code sent to the new address only works for them.
ALTER TABLE login_tokens ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
