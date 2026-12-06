-- LendFlow LMS — PostgreSQL 17 schema (schema only, NO data).
--
-- Reproduces the final PGlite schema defined in server/src/db.ts (initSchema):
-- the 7 CREATE TABLE statements plus the later ALTER TABLE ... ADD COLUMN
-- additions, folded in at the end of each table in the same order, so the
-- column order matches the live PGlite tables and pglite-export.json.
--
-- The original schema has no secondary indexes; only the PRIMARY KEY and
-- UNIQUE constraints below (which create their own indexes). Constraint
-- names are left to PostgreSQL's defaults, which match what PGlite generated
-- (e.g. clients_pkey, clients_code_key, loans_client_id_fkey).
--
-- Plain CREATE TABLE (no IF NOT EXISTS) on purpose: if any table already
-- exists, this fails instead of silently merging with existing data.
-- Run inside a transaction (the migration script does this).

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE clients (
  id SERIAL PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT DEFAULT '',
  address TEXT DEFAULT '',
  id_proof_ref TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  pan_number TEXT DEFAULT '',
  cibil_score INTEGER DEFAULT 0,
  cibil_band TEXT DEFAULT '',
  cibil_report_json TEXT DEFAULT '',
  cibil_checked_at TEXT DEFAULT ''
);

CREATE TABLE loans (
  id SERIAL PRIMARY KEY,
  loan_code TEXT UNIQUE NOT NULL,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  principal_disbursed NUMERIC(14, 2) NOT NULL,
  principal_outstanding NUMERIC(14, 2) NOT NULL,
  monthly_interest_rate NUMERIC(6, 3) NOT NULL,
  interest_type TEXT NOT NULL DEFAULT 'REDUCING',
  disbursement_date TEXT NOT NULL,
  due_day INTEGER NOT NULL,
  maturity_date TEXT DEFAULT '',
  collateral_note TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  closed_date TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  loan_category TEXT NOT NULL DEFAULT 'UNSECURED',
  asset_type TEXT DEFAULT 'NONE',
  property_identifier TEXT DEFAULT '',
  collateral_value NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ltv_limit_percent NUMERIC(5, 2) NOT NULL DEFAULT 60,
  cibil_score_at_disbursement INTEGER DEFAULT 0,
  policy_override BOOLEAN DEFAULT FALSE,
  override_reason TEXT DEFAULT ''
);

CREATE TABLE transactions (
  id SERIAL PRIMARY KEY,
  receipt_no TEXT UNIQUE NOT NULL,
  loan_id INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  tx_type TEXT NOT NULL,
  tx_date TEXT NOT NULL,
  total_amount NUMERIC(14, 2) NOT NULL,
  interest_component NUMERIC(14, 2) NOT NULL DEFAULT 0,
  principal_component NUMERIC(14, 2) NOT NULL DEFAULT 0,
  payment_mode TEXT NOT NULL DEFAULT 'UPI',
  reference_no TEXT DEFAULT '',
  balance_principal_after NUMERIC(14, 2) NOT NULL,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE reminder_logs (
  id SERIAL PRIMARY KEY,
  reminder_key TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL,
  snoozed_until TEXT DEFAULT '',
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE loan_documents (
  id SERIAL PRIMARY KEY,
  loan_id INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  doc_category TEXT NOT NULL DEFAULT 'PROMISSORY_NOTE',
  title TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  storage_rel_path TEXT NOT NULL,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE cibil_checks (
  id SERIAL PRIMARY KEY,
  pan_number TEXT NOT NULL,
  applicant_name TEXT DEFAULT '',
  client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  score INTEGER NOT NULL,
  score_band TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'BUREAU_API_SANDBOX',
  report_json TEXT NOT NULL,
  checked_at TIMESTAMPTZ DEFAULT NOW()
);
