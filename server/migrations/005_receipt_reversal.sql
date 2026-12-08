-- LendFlow LMS — receipt reversal (schema only, NO data).
--
-- Adds three columns to transactions. Every existing receipt gets '' (not reversed); nothing else changes.
-- A reversed receipt is kept with its number, amounts and date, plus when, by whom and why it was reversed.
-- Calculations ignore reversed receipts. The server also runs this on startup (ADD COLUMN IF NOT EXISTS
-- in src/db.ts and src/db-pglite.ts), so running this file by hand is optional.

ALTER TABLE transactions ADD COLUMN IF NOT EXISTS reversed_at TEXT NOT NULL DEFAULT '';
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS reversed_by TEXT NOT NULL DEFAULT '';
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS reversal_reason TEXT NOT NULL DEFAULT '';
