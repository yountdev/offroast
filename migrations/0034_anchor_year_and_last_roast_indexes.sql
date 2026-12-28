-- Virtual anchor_year column and covering indexes for Rewind and global lastRoastDate lookups.
ALTER TABLE bags ADD COLUMN anchor_year INTEGER GENERATED ALWAYS AS (
  CASE
    WHEN roast_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*' THEN CAST(substr(roast_date, 1, 4) AS INTEGER)
    WHEN created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*' THEN CAST(substr(created_at, 1, 4) AS INTEGER)
  END
) VIRTUAL;

CREATE INDEX bags_user_anchor_year ON bags(user_id, anchor_year);
CREATE INDEX bags_user_dated_id ON bags(user_id, id DESC, roast_date) WHERE roast_date IS NOT NULL;
