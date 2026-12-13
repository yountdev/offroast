-- Bags no longer track where they were bought.
ALTER TABLE bags DROP COLUMN source_id;
DROP TABLE sources;
