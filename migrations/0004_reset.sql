-- Password reset: asked = when the player asked for help; the admin's one-time link is stored only as a hash.
ALTER TABLE users ADD COLUMN asked INTEGER;
ALTER TABLE users ADD COLUMN reset_hash TEXT;
ALTER TABLE users ADD COLUMN reset_exp INTEGER;
