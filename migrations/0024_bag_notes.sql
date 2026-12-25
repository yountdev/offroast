-- Dated notes on a bag. Editing one keeps its created_at.
-- Triggers stay on one line each so test/helpers/d1.ts can split this file.
CREATE TABLE bag_notes (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  bag_id     INTEGER NOT NULL REFERENCES bags(id) ON DELETE CASCADE,
  body       TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 5000),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  changed_at TEXT
);
CREATE INDEX bag_notes_bag ON bag_notes(bag_id, created_at);
CREATE INDEX bag_notes_user ON bag_notes(user_id, changed_at);

CREATE TRIGGER bag_notes_sync_insert AFTER INSERT ON bag_notes BEGIN UPDATE bag_notes SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; DELETE FROM tombstones WHERE user_id = NEW.user_id AND tbl = 'bag_notes' AND row_key = CAST(NEW.id AS TEXT); END;
CREATE TRIGGER bag_notes_sync_update AFTER UPDATE ON bag_notes WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE bag_notes SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
CREATE TRIGGER bag_notes_sync_delete AFTER DELETE ON bag_notes BEGIN INSERT OR REPLACE INTO tombstones (user_id, tbl, row_key, deleted_at) VALUES (OLD.user_id, 'bag_notes', CAST(OLD.id AS TEXT), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;

CREATE TRIGGER bag_notes_owner_insert BEFORE INSERT ON bag_notes WHEN EXISTS (SELECT 1 FROM bags WHERE id = NEW.bag_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;
CREATE TRIGGER bag_notes_owner_update BEFORE UPDATE OF user_id, bag_id ON bag_notes WHEN EXISTS (SELECT 1 FROM bags WHERE id = NEW.bag_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;

-- A deleted bag's notes wait here with it. One row each, because D1 can't load a dump with a statement over 100 KB.
CREATE TABLE deleted_notes (
  id             INTEGER PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  deleted_bag_id INTEGER NOT NULL REFERENCES deleted_bags(id) ON DELETE CASCADE,
  body           TEXT NOT NULL,
  created_at     TEXT NOT NULL
);
CREATE INDEX deleted_notes_bag ON deleted_notes(deleted_bag_id);
CREATE INDEX deleted_notes_user ON deleted_notes(user_id);
CREATE TRIGGER deleted_notes_owner_insert BEFORE INSERT ON deleted_notes WHEN EXISTS (SELECT 1 FROM deleted_bags WHERE id = NEW.deleted_bag_id AND user_id <> NEW.user_id) BEGIN SELECT RAISE(ABORT, 'owner mismatch'); END;

-- Limits that only keep costs and page sizes predictable.
CREATE TRIGGER bag_notes_bag_limit BEFORE INSERT ON bag_notes WHEN (SELECT count(*) FROM bag_notes WHERE bag_id = NEW.bag_id) >= 100 BEGIN SELECT RAISE(ABORT, 'limit reached: 100 notes on a bag'); END;
CREATE TRIGGER bag_notes_limit BEFORE INSERT ON bag_notes WHEN (SELECT count(*) FROM bag_notes WHERE user_id = NEW.user_id) >= 10000 BEGIN SELECT RAISE(ABORT, 'limit reached: 10,000 notes'); END;
