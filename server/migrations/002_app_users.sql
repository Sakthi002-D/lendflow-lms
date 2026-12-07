-- LendFlow LMS — admin login users (schema only, NO data).
--
-- The server also creates this table on startup (CREATE TABLE IF NOT EXISTS in
-- src/db.ts and src/db-pglite.ts), so running this file by hand is optional.
-- The first admin is created by the server from ADMIN_USERNAME / ADMIN_PASSWORD
-- in server/.env; never insert a password hash here.

CREATE TABLE IF NOT EXISTS app_users (
  id SERIAL PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
