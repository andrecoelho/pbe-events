-- The Results page's placement tiers (#114), saved with the event so every organizer and every reload sees the same
-- ones: the points that count as 100% (NULL is the event's max points, the official rule) and the 1st and 2nd place
-- cutoffs, in whole percent of it.
ALTER TABLE events
  ADD COLUMN results_reference INTEGER CHECK (results_reference > 0),
  ADD COLUMN first_place_percent INTEGER NOT NULL DEFAULT 90,
  ADD COLUMN second_place_percent INTEGER NOT NULL DEFAULT 80,
  ADD CONSTRAINT events_place_percents CHECK (
    second_place_percent >= 1 AND second_place_percent < first_place_percent AND first_place_percent <= 99
  );
