-- The admin confirms one session of a day and says where to meet.
ALTER TABLE events ADD COLUMN confirmed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE events ADD COLUMN place TEXT NOT NULL DEFAULT '';
