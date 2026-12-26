-- Two more note families: Stone fruit and Green fruit. No note changes family here. `orange`, once Orchard fruit, stays allowed for rows that still have it, and the app reads those by name.
-- Swapping only the column leaves the table in place, so bag_tags and the triggers that point at it aren't touched.
-- Going back to code from before this: run both lines below just before that code goes live, and AGAIN once it is live.
-- People can still save the two new families until then, and the old code can't show them. Repeating the lines is safe.
-- Run them again after loading a JSON backup made by the new code, too.
--   UPDATE tags SET family = 'orange' WHERE family IN ('stone', 'green_fruit');
--   UPDATE deleted_bags SET bag = replace(replace(bag, '"family":"stone"', '"family":"orange"'), '"family":"green_fruit"', '"family":"orange"') WHERE bag LIKE '%"family":"stone"%' OR bag LIKE '%"family":"green_fruit"%';
DROP TRIGGER tags_sync_update;
ALTER TABLE tags ADD COLUMN new_family TEXT CHECK (new_family IN ('red','purple','pink','yellow','orange','green','blue','brown','sweet','tropical','stone','green_fruit'));
UPDATE tags SET new_family = family;
ALTER TABLE tags DROP COLUMN family;
ALTER TABLE tags RENAME COLUMN new_family TO family;
CREATE TRIGGER tags_sync_update AFTER UPDATE ON tags WHEN NEW.changed_at IS OLD.changed_at BEGIN UPDATE tags SET changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE rowid = NEW.rowid; END;
