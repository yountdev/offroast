-- When a bag was opened and emptied (YYYY-MM-DD). Null means not recorded:
-- bags imported or emptied before this migration have no dates.
ALTER TABLE bags ADD COLUMN opened_on TEXT;
ALTER TABLE bags ADD COLUMN emptied_on TEXT;
