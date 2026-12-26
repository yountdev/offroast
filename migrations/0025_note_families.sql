-- Two more note families: Sweet and Tropical fruit. No note changes family here. `blue` stays allowed for rows that still have it.
-- Swapping only the column leaves the table in place, so bag_tags and the triggers that point at it aren't touched.
-- Going back to code from before this: run both lines below just before that code goes live, and AGAIN once it is live.
-- People can still save the two new families until then, and the old code can't show them. Repeating the lines is safe.
-- Run them again after loading a JSON backup made by the new code, too.
--   UPDATE tags SET family = CASE family WHEN 'sweet' THEN 'brown' ELSE 'orange' END WHERE family IN ('sweet', 'tropical');
--   UPDATE deleted_bags SET bag = replace(replace(bag, '"family":"sweet"', '"family":"brown"'), '"family":"tropical"', '"family":"orange"') WHERE bag LIKE '%"family":"sweet"%' OR bag LIKE '%"family":"tropical"%';
DROP TRIGGER tags_sync_update;
ALTER TABLE tags ADD COLUMN new_family TEXT CHECK (new_family IN ('red','purple','pink','yellow','orange','green','blue','brown','sweet','tropical'));
UPDATE tags SET new_family = family;
ALTER TABLE tags DROP COLUMN family;
ALTER TABLE tags RENAME COLUMN new_family TO family;
CREATE TRIGGER tags_sync_update AFTER UPDATE ON tags WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE tags SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
