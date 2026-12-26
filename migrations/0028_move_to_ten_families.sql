-- Moves the owner's notes into the families from 0027, and splits up everyone's Orchard fruit (`orange`) by name, the way the app already shows it.
-- A note in the list is skipped if its family has changed since the list was made on December 25, 2026.
-- Orchard fruit that matches nothing below gets no family, so its owner can pick one.
-- Going back needs the full SQL dump or Time Travel: afterward an apple from Orchard fruit and a strawberry look the same.
WITH moves (name, was, now) AS (VALUES
  ('Dandelion', 'green', 'pink'),
  ('Goji', 'purple', 'red'),
  ('Gooseberry', 'purple', 'green_fruit'),
  ('Green kiwi', 'tropical', 'green_fruit'),
  ('Honeydew', 'tropical', 'green_fruit'),
  ('Rose lemonade', 'yellow', 'pink'),
  ('Strawberry lemonade', 'yellow', 'red'),
  ('Tree tomato', 'tropical', 'red'),
  ('Watermelon', 'tropical', 'red')
)
UPDATE tags SET family = moves.now FROM moves WHERE tags.user_id = 1 AND tags.kind = 'tasting_note' AND tags.name = moves.name AND tags.family = moves.was;
UPDATE tags SET family = CASE
  WHEN name LIKE '%watermelon%' OR name LIKE '%tree tomato%' THEN 'red'
  WHEN name LIKE '%green apple%' OR name LIKE '%honeydew%' OR name LIKE '%kiwi%' THEN 'green_fruit'
  WHEN name LIKE '%pineapple%' OR name LIKE '%mango%' OR name LIKE '%papaya%' OR name LIKE '%passion%' OR name LIKE '%guava%' OR name LIKE '%lychee%' OR name LIKE '%banana%' OR name LIKE '%coconut%' OR name LIKE '%tamarind%' OR name LIKE '%starfruit%' OR name LIKE '%star fruit%' OR name LIKE '%melon%' OR name LIKE '%canteloupe%' OR name LIKE '%cantaloupe%' OR name LIKE '%tropical%' THEN 'tropical'
  WHEN name LIKE '%orange%' OR name LIKE '%mandarin%' OR name LIKE '%tangerine%' OR name LIKE '%clementine%' OR name LIKE '%satsuma%' OR name LIKE '%tangelo%' OR name LIKE '%kumquat%' OR name LIKE '%grapefruit%' OR name LIKE '%marmalade%' OR name LIKE '%citrus%' OR name LIKE '%lemon%' OR name LIKE '%lime%' THEN 'yellow'
  WHEN name LIKE '%peach%' OR name LIKE '%apricot%' OR name LIKE '%nectarine%' OR name LIKE '%stone fruit%' OR name LIKE '%georgia fuzzy%' THEN 'stone'
  WHEN name LIKE '%apple%' THEN 'red'
  WHEN name LIKE '%pear%' OR name LIKE '%grape%' OR name LIKE '%chasselas%' OR name LIKE '%quince%' THEN 'green_fruit'
END WHERE family = 'orange';
