-- LendFlow LMS — loan edit audit trail (schema only, NO data).
--
-- One row per changed field when a loan is edited (old value, new value, reason, user, time).
-- Additive only: no existing table or column is changed. The server also creates this table
-- on startup (CREATE TABLE IF NOT EXISTS in src/db.ts and src/db-pglite.ts), so running this
-- file by hand is optional. Rows are removed together with their loan (ON DELETE CASCADE).

CREATE TABLE IF NOT EXISTS loan_change_log (
  id SERIAL PRIMARY KEY,
  loan_id INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  loan_code TEXT NOT NULL,
  changed_at TIMESTAMPTZ DEFAULT NOW(),
  changed_by TEXT NOT NULL DEFAULT '',
  field TEXT NOT NULL,
  old_value TEXT NOT NULL DEFAULT '',
  new_value TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT ''
);
