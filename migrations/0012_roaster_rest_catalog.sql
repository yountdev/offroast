-- Rests the roasters state themselves (docs/research/roaster-rest.md). Fills only roasters with no rest set.
UPDATE roasters SET rest_min_days = 14 WHERE rest_min_days IS NULL AND name IN ('Sey', 'Flower Child', 'DAK', 'Subtext', 'April', 'Manhattan');
UPDATE roasters SET rest_min_days = 21 WHERE rest_min_days IS NULL AND name IN ('Hydrangea', 'Prodigal');
UPDATE roasters SET rest_min_days = 40 WHERE rest_min_days IS NULL AND name = 'H&S';
UPDATE roasters SET rest_min_days = 45 WHERE rest_min_days IS NULL AND name = 'September';

UPDATE roasters SET rest_min_days = 42 WHERE name = 'Big Sur';
