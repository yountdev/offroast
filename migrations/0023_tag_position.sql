-- Where a tasting note sits on its bag, first to last. Null for other tags, and for notes added by code from before this.
-- Until now nothing stored the order, but every save wrote a bag's notes one by one in the order given, so rowids still have it.
ALTER TABLE bag_tags ADD COLUMN position INTEGER;
UPDATE bag_tags SET position = (SELECT count(*) FROM bag_tags b JOIN tags t ON t.id = b.tag_id WHERE b.bag_id = bag_tags.bag_id AND t.kind = 'tasting_note' AND b.rowid < bag_tags.rowid) WHERE tag_id IN (SELECT id FROM tags WHERE kind = 'tasting_note');
