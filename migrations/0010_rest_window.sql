-- Rest window inputs. Null roast_level means no window is shown.
ALTER TABLE bags ADD COLUMN roast_level TEXT CHECK (roast_level IN ('ultralight','extralight','light','medium_light','medium','medium_dark','dark'));
ALTER TABLE bags ADD COLUMN agtron INTEGER CHECK (agtron BETWEEN 0 AND 150);
ALTER TABLE bags ADD COLUMN rest_days INTEGER CHECK (rest_days BETWEEN 0 AND 365);
ALTER TABLE roasters ADD COLUMN rest_min_days INTEGER CHECK (rest_min_days BETWEEN 0 AND 365);

-- Minimum rest published by roasters (Dec 2026).
UPDATE roasters SET rest_min_days = 40 WHERE name = 'H&S';
UPDATE roasters SET rest_min_days = 30 WHERE name = 'Shoebox';
UPDATE roasters SET rest_min_days = 60 WHERE name IN ('Bean’s Beans', 'Bean''s Beans');
UPDATE roasters SET rest_min_days = 42 WHERE name = 'CETO';
UPDATE roasters SET rest_min_days = 45 WHERE name = 'XLIII';
UPDATE roasters SET rest_min_days = 30 WHERE name = 'Big Sur';
UPDATE roasters SET rest_min_days = 60 WHERE name = 'Walnuts';
UPDATE roasters SET rest_min_days = 21 WHERE name = 'Hydrangea';
