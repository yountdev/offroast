-- Made-up bags for screenshot checks. Never run against the live database.
INSERT INTO roasters (id, name) VALUES (1, 'Northbound Roasters'), (2, 'Little Hill Coffee'), (3, 'Harbor & Field'), (4, 'Quiet Fox');
INSERT INTO origins (id, name) VALUES (1, 'Ethiopia'), (2, 'Colombia'), (3, 'Kenya'), (4, 'Panama'), (5, 'Rwanda');
INSERT INTO sources (id, name) VALUES (1, 'Roaster site'), (2, 'Subscription');

INSERT INTO tags (id, kind, name, family) VALUES
  (1, 'processing', 'Washed', NULL), (2, 'processing', 'Natural', NULL), (3, 'processing', 'Anaerobic', NULL),
  (4, 'varietal', 'Gesha', NULL), (5, 'varietal', 'SL28', NULL), (6, 'varietal', 'Pink Bourbon', NULL),
  (7, 'tasting_note', 'Strawberry', 'red'), (8, 'tasting_note', 'Blueberry', 'purple'), (9, 'tasting_note', 'Rose', 'pink'),
  (10, 'tasting_note', 'Lemon', 'yellow'), (11, 'tasting_note', 'Apricot', 'orange'), (12, 'tasting_note', 'Green apple', 'green'),
  (13, 'tasting_note', 'Jasmine', 'blue'), (14, 'tasting_note', 'Cocoa', 'brown');

INSERT INTO bags (id, name, state, roaster_id, origin_id, source_id, amount_g, roast_date) VALUES
  (1, 'Gedeb Washed', 'open', 1, 1, 1, 250, date('now', '-24 days')),
  (2, 'Finca El Paraiso Lychee', 'sealed', 2, 2, 1, 100, date('now', '-9 days')),
  (3, 'Kiambu AA', 'sealed', 3, 3, 2, 250, date('now', '-16 days')),
  (4, 'Hacienda La Esmeralda Gesha', 'frozen', 4, 4, 1, 100, date('now', '-70 days')),
  (5, 'Nyamasheke Natural', 'open', 1, 5, 2, 250, date('now', '-31 days')),
  (6, 'Guji Anaerobic', 'frozen', 2, 1, 1, 150, date('now', '-55 days')),
  (7, 'Huila Pink Bourbon', 'sealed', 3, 2, 1, 200, date('now', '-4 days')),
  (8, 'Nyeri Peaberry', 'empty', 1, 3, 2, 250, date('now', '-60 days')),
  (9, 'Boquete Catuai', 'sealed', 4, 4, 1, 250, NULL),
  (10, 'Sidama Bensa', 'empty', 3, 1, 1, 100, date('now', '-90 days')),
  (11, 'Kayanza Red Honey', 'sealed', 4, 5, 2, 250, date('now', '-12 days')),
  (12, 'Tolima Decaf', 'open', 2, 2, 1, 340, date('now', '-20 days'));

INSERT INTO bag_tags (bag_id, tag_id) VALUES
  (1, 1), (1, 10), (1, 13), (2, 3), (2, 9), (2, 7), (3, 1), (3, 5), (3, 8), (4, 4), (4, 13), (4, 11),
  (5, 2), (5, 7), (5, 14), (6, 3), (6, 8), (7, 6), (7, 12), (7, 11), (8, 5), (10, 1), (11, 11), (12, 14);

INSERT INTO freezes (bag_id, started_on, ended_on, state_before) VALUES
  (4, date('now', '-60 days'), NULL, 'sealed'),
  (6, date('now', '-40 days'), NULL, 'sealed'),
  (5, date('now', '-25 days'), date('now', '-10 days'), 'sealed');
