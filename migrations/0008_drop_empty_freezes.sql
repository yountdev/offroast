-- Freezes thawed on the day they started counted no days. Freezing and thawing no longer keeps them.
DELETE FROM freezes WHERE ended_on IS NOT NULL AND started_on = ended_on;
