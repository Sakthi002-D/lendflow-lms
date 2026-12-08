-- LendFlow LMS — client profile photo (schema only, NO data).
--
-- Adds one column. Every existing client gets '' (no photo); nothing else changes.
-- The server also runs this on startup (ADD COLUMN IF NOT EXISTS in src/db.ts and src/db-pglite.ts),
-- so running this file by hand is optional. Photo files live under uploads/client-photos/<client code>/.

ALTER TABLE clients ADD COLUMN IF NOT EXISTS photo_rel_path TEXT NOT NULL DEFAULT '';
