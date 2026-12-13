ALTER TABLE freezes ADD COLUMN mode TEXT NOT NULL DEFAULT 'bag'
  CHECK (mode = 'bag' OR (mode = 'doses' AND state_before = 'open'));
