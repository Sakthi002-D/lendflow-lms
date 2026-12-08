// LendFlow LMS — database access layer with switchable driver.
//
//   DB_DRIVER unset / empty      -> PGlite (default, so deployments without a database,
//                                   e.g. the Render demo, keep working unchanged)
//   DB_DRIVER=pglite             -> original embedded PGlite implementation (db-pglite.ts)
//   DB_DRIVER=postgres           -> PostgreSQL via a `pg` connection pool (DATABASE_URL)
//
// Configuration is read from server/.env (process environment takes precedence).
//
// Public interface used by index.ts is unchanged:
//   getDb(), uploadsDir, clearAllPortfolioData(db), seedSamplePortfolio(db)
//
// PostgreSQL startup NEVER seeds sample data, sample documents or demo backfills.
// It only ensures the schema exists (CREATE ... IF NOT EXISTS / ADD COLUMN IF NOT
// EXISTS, which are no-ops on the migrated database) and inserts default settings
// with ON CONFLICT DO NOTHING, so existing values are never overwritten.
// Demo functions live in demo-data.ts and run only via the explicit admin routes.

import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';
import type { PGlite } from '@electric-sql/pglite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// server/.env — resolves the same from src/ (tsx) and dist/ (compiled).
dotenv.config({ path: path.resolve(__dirname, '../.env') });

export type DbDriver = 'postgres' | 'pglite';

function resolveDriver(): DbDriver {
  // PostgreSQL is used ONLY when explicitly requested.
  const raw = (process.env.DB_DRIVER?.trim() || 'pglite').toLowerCase();
  if (raw === 'postgres' || raw === 'pglite') return raw;
  throw new Error(`Invalid DB_DRIVER "${raw}". Use "postgres" or "pglite".`);
}

export const dbDriver: DbDriver = resolveDriver();

const defaultUploadsDir = path.resolve(__dirname, '../data/uploads');

function resolveUploadsDir(): string {
  const override = process.env.LENDFLOW_UPLOADS_DIR?.trim();
  if (!override) return defaultUploadsDir;
  if (dbDriver === 'pglite') {
    // db-pglite.ts uses a fixed uploads path; refuse a mismatch rather than split storage.
    throw new Error('LENDFLOW_UPLOADS_DIR is only supported with DB_DRIVER=postgres.');
  }
  return path.resolve(override);
}

export const uploadsDir = resolveUploadsDir();

/** Result shape shared by PGlite and node-postgres. */
export interface DbResult<T> {
  rows: T[];
  rowCount?: number | null;
}

/** Driver-neutral database handle (satisfied by both PGlite and PostgresDb). */
export interface Db {
  query<T = any>(sql: string, params?: unknown[]): Promise<DbResult<T>>;
  exec(sql: string): Promise<unknown>;
}

// ---------------------------------------------------------------------------
// PostgreSQL implementation
// ---------------------------------------------------------------------------

class PostgresDb implements Db {
  constructor(readonly pool: pg.Pool) {}

  /** Parameterized query ($1, $2, ...). Returns rows like PGlite does. */
  async query<T = any>(sql: string, params?: unknown[]): Promise<DbResult<T>> {
    const res = params === undefined
      ? await this.pool.query(sql)
      : await this.pool.query(sql, params as any[]);
    return { rows: res.rows as T[], rowCount: res.rowCount };
  }

  /** Multi-statement SQL without parameters (simple query protocol), like PGlite.exec. */
  async exec(sql: string): Promise<unknown> {
    return this.pool.query(sql);
  }

  /** Run fn inside BEGIN/COMMIT on one pooled connection; ROLLBACK on error. */
  async transaction<R>(fn: (tx: Db) => Promise<R>): Promise<R> {
    const client = await this.pool.connect();
    const tx: Db = {
      query: async <T = any>(sql: string, params?: unknown[]) => {
        const res = params === undefined ? await client.query(sql) : await client.query(sql, params as any[]);
        return { rows: res.rows as T[], rowCount: res.rowCount };
      },
      exec: (sql: string) => client.query(sql),
    };
    try {
      await client.query('BEGIN');
      const result = await fn(tx);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

function describeTarget(url: string): string {
  try {
    const u = new URL(url);
    return `database=${decodeURIComponent(u.pathname.slice(1))} host=${u.hostname}:${u.port || '5432'}`;
  } catch {
    return 'database=<unparseable DATABASE_URL>';
  }
}

async function createPostgresDb(): Promise<PostgresDb> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set (server/.env). Required for DB_DRIVER=postgres.');
  }
  const pool = new pg.Pool({
    connectionString,
    max: Number(process.env.PG_POOL_MAX || 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    application_name: 'lendflow-lms',
    // Match PGlite's session time zone so timestamp handling is identical.
    options: '-c TimeZone=UTC',
  });
  // Idle-client errors must not crash the process; never log the connection string.
  pool.on('error', (err: Error & { code?: string }) => {
    console.error(`PostgreSQL pool error: code=${err.code ?? '-'} ${err.message}`);
  });

  const db = new PostgresDb(pool);
  try {
    await initPostgresSchema(db);
  } catch (err) {
    await pool.end().catch(() => {});
    throw err;
  }
  console.log(`Database: PostgreSQL (${describeTarget(connectionString)})`);
  return db;
}

// Same DDL as the original initSchema (db-pglite.ts), all idempotent.
const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS clients (
    id SERIAL PRIMARY KEY,
    code TEXT UNIQUE NOT NULL,
    full_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT DEFAULT '',
    address TEXT DEFAULT '',
    id_proof_ref TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS loans (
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
    created_at TIMESTAMPTZ DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS transactions (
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

  CREATE TABLE IF NOT EXISTS reminder_logs (
    id SERIAL PRIMARY KEY,
    reminder_key TEXT UNIQUE NOT NULL,
    status TEXT NOT NULL,
    snoozed_until TEXT DEFAULT '',
    updated_at TIMESTAMPTZ DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS loan_documents (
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

  CREATE TABLE IF NOT EXISTS cibil_checks (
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

  ALTER TABLE clients ADD COLUMN IF NOT EXISTS pan_number TEXT DEFAULT '';
  ALTER TABLE clients ADD COLUMN IF NOT EXISTS cibil_score INTEGER DEFAULT 0;
  ALTER TABLE clients ADD COLUMN IF NOT EXISTS cibil_band TEXT DEFAULT '';
  ALTER TABLE clients ADD COLUMN IF NOT EXISTS cibil_report_json TEXT DEFAULT '';
  ALTER TABLE clients ADD COLUMN IF NOT EXISTS cibil_checked_at TEXT DEFAULT '';
  -- Client profile photo (path under uploads/, '' = no photo). See migrations/004_client_photo.sql.
  ALTER TABLE clients ADD COLUMN IF NOT EXISTS photo_rel_path TEXT NOT NULL DEFAULT '';
  -- Receipt reversal (receipt kept, marked reversed). See migrations/005_receipt_reversal.sql.
  ALTER TABLE transactions ADD COLUMN IF NOT EXISTS reversed_at TEXT NOT NULL DEFAULT '';
  ALTER TABLE transactions ADD COLUMN IF NOT EXISTS reversed_by TEXT NOT NULL DEFAULT '';
  ALTER TABLE transactions ADD COLUMN IF NOT EXISTS reversal_reason TEXT NOT NULL DEFAULT '';

  ALTER TABLE loans ADD COLUMN IF NOT EXISTS loan_category TEXT NOT NULL DEFAULT 'UNSECURED';
  ALTER TABLE loans ADD COLUMN IF NOT EXISTS asset_type TEXT DEFAULT 'NONE';
  ALTER TABLE loans ADD COLUMN IF NOT EXISTS property_identifier TEXT DEFAULT '';
  ALTER TABLE loans ADD COLUMN IF NOT EXISTS collateral_value NUMERIC(14, 2) NOT NULL DEFAULT 0;
  ALTER TABLE loans ADD COLUMN IF NOT EXISTS ltv_limit_percent NUMERIC(5, 2) NOT NULL DEFAULT 60;
  ALTER TABLE loans ADD COLUMN IF NOT EXISTS cibil_score_at_disbursement INTEGER DEFAULT 0;
  ALTER TABLE loans ADD COLUMN IF NOT EXISTS policy_override BOOLEAN DEFAULT FALSE;
  ALTER TABLE loans ADD COLUMN IF NOT EXISTS override_reason TEXT DEFAULT '';

  -- Admin login (see migrations/002_app_users.sql). Not touched by clear-all / seed-demo.
  CREATE TABLE IF NOT EXISTS app_users (
    id SERIAL PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
  );

  -- Loan edit audit trail (see migrations/003_loan_change_log.sql).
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
`;

// Same defaults as the original; inserted only when the key is absent.
const DEFAULT_SETTINGS: Record<string, string> = {
  business_name: 'Yogeshwaran Finance & Capital',
  lender_name: 'Yogeshwaran',
  lender_phone: '+91 98765 43210',
  currency_symbol: '₹',
  currency_code: 'INR',
  upcoming_reminder_days: '7',
  cibil_min_unsecured: '650',
  unsecured_limit_excellent: '500000',
  unsecured_limit_good: '300000',
  unsecured_limit_fair: '100000',
  property_ltv_excellent: '70',
  property_ltv_good: '60',
  property_ltv_fair: '50',
  property_ltv_subprime: '40',
  other_collateral_ltv_bonus: '10',
  cibil_live_api_url: '',
  cibil_live_api_key: '',
};

async function initPostgresSchema(db: PostgresDb): Promise<void> {
  fs.mkdirSync(uploadsDir, { recursive: true });
  await db.transaction(async (tx) => {
    await tx.exec(SCHEMA_SQL);
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      await tx.query(
        `INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING`,
        [key, value]
      );
    }
  });
  // Intentionally NO seedSamplePortfolio / seedSampleDocuments / demo backfill here.
}

// ---------------------------------------------------------------------------
// Public API (unchanged for index.ts)
// ---------------------------------------------------------------------------

let dbPromise: Promise<Db> | null = null;

export function getDb(): Promise<Db> {
  if (!dbPromise) {
    dbPromise = (async (): Promise<Db> => {
      if (dbDriver === 'pglite') {
        const legacy = await import('./db-pglite.js');
        const db = await legacy.getDb();
        console.log(`Database: PGlite (data/pglite)${process.env.DB_DRIVER?.trim() ? '' : ' — default, DB_DRIVER not set'}`);
        return db as Db;
      }
      return createPostgresDb();
    })().catch((err) => {
      dbPromise = null; // allow a later retry
      throw err;
    });
  }
  return dbPromise;
}

/** Run fn in a single transaction on whichever driver is active. */
export async function withTransaction<R>(fn: (tx: Db) => Promise<R>): Promise<R> {
  const db = await getDb();
  if (db instanceof PostgresDb) return db.transaction(fn);
  return (db as unknown as PGlite).transaction((tx) => fn(tx as unknown as Db)) as Promise<R>;
}

/** Close the PostgreSQL pool (no-op for PGlite). */
export async function closeDb(): Promise<void> {
  if (!dbPromise) return;
  const db = await dbPromise.catch(() => null);
  dbPromise = null;
  if (db instanceof PostgresDb) await db.close();
}

// DEMO RESET — explicit admin routes only. Never called during startup.
export async function clearAllPortfolioData(db: Db): Promise<void> {
  if (dbDriver === 'pglite') {
    const legacy = await import('./db-pglite.js');
    return legacy.clearAllPortfolioData(db as unknown as PGlite);
  }
  const demo = await import('./demo-data.js');
  return demo.clearAllPortfolioData(db);
}

export async function seedSamplePortfolio(db: Db): Promise<void> {
  if (dbDriver === 'pglite') {
    const legacy = await import('./db-pglite.js');
    return legacy.seedSamplePortfolio(db as unknown as PGlite);
  }
  const demo = await import('./demo-data.js');
  return demo.seedSamplePortfolio(db);
}
