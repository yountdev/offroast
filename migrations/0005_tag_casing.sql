UPDATE tags SET name = 'Red Honey' WHERE kind = 'processing' AND name = 'Red honey';
UPDATE tags SET name = 'Double Ferment' WHERE kind = 'processing' AND name = 'Double ferment';
UPDATE tags SET name = 'Extended Ferment' WHERE kind = 'processing' AND name = 'Extended ferment';
UPDATE tags SET name = 'Typica Mejorado' WHERE kind = 'varietal' AND name = 'Typica mejorado';
UPDATE tags SET name = 'Red Catuai' WHERE kind = 'varietal' AND name = 'Red Catui' AND NOT EXISTS (SELECT 1 FROM tags WHERE kind = 'varietal' AND name = 'Red Catuai');
UPDATE tags SET name = 'Parainema' WHERE kind = 'varietal' AND name = 'Paraneima' AND NOT EXISTS (SELECT 1 FROM tags WHERE kind = 'varietal' AND name = 'Parainema');
