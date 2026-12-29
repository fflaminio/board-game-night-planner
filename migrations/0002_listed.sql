-- listed = 1: proposed by the admin. 0: only voted by someone who browsed the whole collection.
ALTER TABLE games ADD COLUMN listed INTEGER NOT NULL DEFAULT 1;
