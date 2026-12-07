-- Each language's color (#8), as #rrggbb. The app always picks one (src/languageColors.ts: the first the event isn't
-- using); the default only covers rows inserted by hand. Existing languages get the palette in the order they were
-- added to their event (ids are UUIDv7, so by id), repeating past the last.
ALTER TABLE languages ADD COLUMN color TEXT NOT NULL DEFAULT '#2563eb' CHECK (color ~ '^#[0-9a-f]{6}$');

UPDATE languages l
SET color = (ARRAY['#2563eb', '#c2410c', '#15803d', '#7c3aed', '#db2777', '#a16207', '#0369a1', '#a21caf', '#78350f', '#57534e'])
  [((n.position - 1) % 10) + 1]
FROM (SELECT id, row_number() OVER (PARTITION BY event_id ORDER BY id) AS position FROM languages) n
WHERE n.id = l.id;
