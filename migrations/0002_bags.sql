CREATE TABLE roasters (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE);
CREATE TABLE origins  (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE);
CREATE TABLE sources  (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE);

CREATE TABLE tags (
  id     INTEGER PRIMARY KEY,
  kind   TEXT NOT NULL CHECK (kind IN ('processing','varietal','tasting_note')),
  name   TEXT NOT NULL COLLATE NOCASE,
  family TEXT CHECK (family IN ('red','purple','pink','yellow','orange','green','blue','brown')),
  UNIQUE (kind, name)
);

CREATE TABLE bags (
  id             INTEGER PRIMARY KEY,
  name           TEXT NOT NULL,
  state          TEXT NOT NULL DEFAULT 'sealed' CHECK (state IN ('sealed','frozen','open','empty')),
  roaster_id     INTEGER REFERENCES roasters(id),
  origin_id      INTEGER REFERENCES origins(id),
  source_id      INTEGER REFERENCES sources(id),
  amount_g       INTEGER NOT NULL DEFAULT 100 CHECK (amount_g > 0),
  roast_date     TEXT,            -- YYYY-MM-DD
  notion_page_id TEXT UNIQUE,     -- import traceability
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE freezes (
  id           INTEGER PRIMARY KEY,
  bag_id       INTEGER NOT NULL REFERENCES bags(id) ON DELETE CASCADE,
  started_on   TEXT NOT NULL,     -- YYYY-MM-DD
  ended_on     TEXT,              -- null while frozen
  state_before TEXT NOT NULL CHECK (state_before IN ('sealed','open')),
  CHECK (ended_on IS NULL OR ended_on >= started_on)
);

CREATE TABLE bag_tags (
  bag_id INTEGER NOT NULL REFERENCES bags(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (bag_id, tag_id)
);

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT INTO settings VALUES ('weekly_grams', '200'), ('other_threshold', '2');

CREATE INDEX bags_state   ON bags(state);
CREATE INDEX bags_roaster ON bags(roaster_id);
CREATE INDEX bag_tags_tag ON bag_tags(tag_id);
CREATE INDEX freezes_bag  ON freezes(bag_id);
CREATE UNIQUE INDEX freezes_one_open ON freezes(bag_id) WHERE ended_on IS NULL;
