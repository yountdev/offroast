ALTER TABLE bags ADD COLUMN caffeine TEXT NOT NULL DEFAULT 'regular' CHECK (caffeine IN ('regular', 'low_caf', 'decaf'));
ALTER TABLE bags ADD COLUMN decaf_method TEXT;
ALTER TABLE bags ADD COLUMN low_caf_reason TEXT;
