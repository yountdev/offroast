-- Where a coffee was grown. Free text, suggested from earlier bags.
ALTER TABLE bags ADD COLUMN producer TEXT;
ALTER TABLE bags ADD COLUMN farm TEXT;
ALTER TABLE bags ADD COLUMN region TEXT;
