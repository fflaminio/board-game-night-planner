-- Email for password recovery. A signup waits here until its link is opened; only the hash of the link is stored.
ALTER TABLE users ADD COLUMN email TEXT;
CREATE TABLE IF NOT EXISTS signups (
  link TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  email TEXT NOT NULL,
  salt TEXT NOT NULL,
  hash TEXT NOT NULL,
  exp INTEGER NOT NULL
);
