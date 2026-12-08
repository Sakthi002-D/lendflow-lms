// LendFlow LMS — shared helpers for routes that change balances or files.
//
// Nothing here changes how interest is calculated (engine.ts). These helpers only:
//   - validate input (amounts, dates, text) so bad values get a clear 400 instead of NaN or a 500,
//   - serialize writes (one write transaction at a time) so receipt / loan / client codes never collide,
//   - keep principal balances chronological,
//   - delete an uploaded file only when no document record references it any more.

import fs from 'node:fs';
import path from 'node:path';
import { Temporal } from 'temporal-polyfill';
import { dbDriver, getDb, uploadsDir, withTransaction } from './db.js';
import type { Db } from './db.js';
import { getTodayPlainDate, round2, settledState } from './engine.js';
import type { LoanRow, TransactionRow } from './engine.js';

/** Error carrying an HTTP status and a message that is safe to show to the user. */
export class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly extra: Record<string, unknown> = {}) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Input parsing
// ---------------------------------------------------------------------------

/** Strict YYYY-MM-DD calendar date (rejects 2026-02-30, "abc", numbers). */
export function parseIsoDate(value: unknown): Temporal.PlainDate | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  try {
    return Temporal.PlainDate.from(value, { overflow: 'reject' });
  } catch {
    return null;
  }
}

const MAX_AMOUNT = 1e11; // fits NUMERIC(14, 2)

/**
 * Non-negative money amount rounded to paise. Empty / missing -> `fallback` (default 0).
 * Returns null for anything that is not a finite number (e.g. "abc", NaN, Infinity, -5).
 */
export function parseAmount(value: unknown, fallback: number | null = 0): number | null {
  if (value === undefined || value === null || value === '') return fallback;
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(n) || n < 0 || n > MAX_AMOUNT) return null;
  return round2(n);
}

/** Monthly interest rate 0–100 %, kept to 3 decimals (column NUMERIC(6, 3)). Null if invalid. */
export function parseRate(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}

/** Trimmed string for optional text fields; non-strings (numbers etc.) are converted, objects rejected. */
export function text(value: unknown, maxLen = 2000): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value.trim().slice(0, maxLen);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).slice(0, maxLen);
  throw new HttpError(400, 'Invalid text field.');
}

export function positiveId(value: unknown): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

// ---------------------------------------------------------------------------
// Serialized write transactions
// ---------------------------------------------------------------------------

const WRITE_LOCK_KEY = 4_050_405;

/**
 * Runs fn in one database transaction while holding the LendFlow write lock, so that
 * code generation (CLT- / LN- / RCP-) and balance updates never interleave.
 * PostgreSQL: transaction-scoped advisory lock. PGlite: single connection, already serial.
 */
export async function writeTransaction<R>(fn: (tx: Db) => Promise<R>): Promise<R> {
  return withTransaction(async (tx) => {
    if (dbDriver === 'postgres') await tx.query('SELECT pg_advisory_xact_lock($1)', [WRITE_LOCK_KEY]);
    return fn(tx);
  });
}

export async function generateNextCode(
  db: Db,
  prefix: string,
  table: 'clients' | 'loans' | 'transactions',
  column: string,
  padLen: number,
  startBase = 1
): Promise<string> {
  const res = await db.query<{ max_id: number | null }>(`SELECT MAX(id) AS max_id FROM ${table}`);
  let seq = Number(res.rows[0]?.max_id ?? 0) + startBase;
  // Ensure uniqueness even if rows were imported or out-of-order
  while (true) {
    const candidate = `${prefix}${String(seq).padStart(padLen, '0')}`;
    const check = await db.query(`SELECT 1 FROM ${table} WHERE ${column} = $1`, [candidate]);
    if (check.rows.length === 0) return candidate;
    seq += 1;
  }
}

// ---------------------------------------------------------------------------
// Principal timeline
// ---------------------------------------------------------------------------

const isAddition = (t: string) => t === 'DISBURSEMENT' || t === 'TOP_UP';

/**
 * Throws 400 if adding a principal movement on `date` would make the principal negative
 * at any point in time (checked in date order, the new entry placed after same-day entries).
 */
export async function assertPrincipalTimeline(
  db: Db,
  loanId: number,
  date: string,
  principalDelta: number
): Promise<void> {
  const txs = (await db.query<TransactionRow>(
    `SELECT tx_type, tx_date, principal_component FROM transactions WHERE loan_id = $1 AND reversed_at = '' ORDER BY tx_date ASC, id ASC`,
    [loanId]
  )).rows;
  let running = 0;
  let inserted = false;
  const apply = (delta: number, when: string) => {
    running = round2(running + delta);
    if (running < -0.009) {
      throw new HttpError(
        400,
        `Principal repayment is more than the principal outstanding on ${when} (${round2(running - delta)}).`
      );
    }
  };
  for (const t of txs) {
    if (!inserted && t.tx_date > date) {
      apply(principalDelta, date);
      inserted = true;
    }
    const p = Number(t.principal_component);
    apply(isAddition(t.tx_type) ? p : -p, t.tx_date);
  }
  if (!inserted) apply(principalDelta, date);
}

/**
 * Recomputes balance_principal_after for every live (not reversed) transaction of the loan in date
 * order, then the loan's principal_disbursed / principal_outstanding / status / closed_date.
 * Closing rule: CLOSED only when the principal is fully repaid AND all interest up to the payoff day
 * is paid or waived (settledState). Refuses to run on a loan without its DISBURSEMENT entry
 * rather than zeroing its principal.
 */
export async function recalculateLoanPrincipalState(db: Db, loanId: number): Promise<void> {
  const loanRes = await db.query<LoanRow>(`SELECT * FROM loans WHERE id = $1`, [loanId]);
  if (loanRes.rows.length === 0) return;

  const txs = (await db.query<TransactionRow>(
    `SELECT * FROM transactions WHERE loan_id = $1 AND reversed_at = '' ORDER BY tx_date ASC, id ASC`,
    [loanId]
  )).rows;
  if (!txs.some((t) => t.tx_type === 'DISBURSEMENT')) {
    throw new Error(`Loan ${loanId} has no DISBURSEMENT transaction; refusing to recalculate its principal.`);
  }

  let disbursed = 0;
  let outstanding = 0;
  for (const tx of txs) {
    const p = Number(tx.principal_component);
    if (isAddition(tx.tx_type)) {
      disbursed = round2(disbursed + p);
      outstanding = round2(outstanding + p);
    } else if (tx.tx_type === 'REPAYMENT' || tx.tx_type === 'WAIVER') {
      outstanding = round2(Math.max(0, outstanding - p));
    }
    if (Math.abs(Number(tx.balance_principal_after) - outstanding) > 0.001) {
      await db.query(`UPDATE transactions SET balance_principal_after = $1 WHERE id = $2`, [outstanding, tx.id]);
    }
  }

  const state = settledState(loanRes.rows[0], txs, getTodayPlainDate());
  const newStatus = state.status;
  const closedDate = state.closed_date;
  await db.query(
    `UPDATE loans SET principal_disbursed = $1, principal_outstanding = $2, status = $3, closed_date = $4 WHERE id = $5`,
    [disbursed, outstanding, newStatus, closedDate, loanId]
  );
}

/**
 * An identical entry (same loan, type, date, amounts, mode, reference) recorded in the last
 * 2 minutes — almost always a double click or a retried request.
 */
export async function findRecentDuplicate(
  db: Db,
  f: { loanId: number; txType: string; date: string; interest: number; principal: number; mode: string; reference: string }
): Promise<string | null> {
  const res = await db.query<{ receipt_no: string }>(
    `SELECT receipt_no FROM transactions
     WHERE loan_id = $1 AND tx_type = $2 AND tx_date = $3
       AND interest_component = $4 AND principal_component = $5
       AND payment_mode = $6 AND COALESCE(reference_no, '') = $7
       AND reversed_at = ''
       AND created_at > NOW() - INTERVAL '2 minutes'
     ORDER BY id DESC LIMIT 1`,
    [f.loanId, f.txType, f.date, f.interest, f.principal, f.mode, f.reference]
  );
  return res.rows[0]?.receipt_no ?? null;
}

// ---------------------------------------------------------------------------
// Uploaded files
// ---------------------------------------------------------------------------

/** Absolute path inside uploadsDir, or null if the relative path escapes it. */
export function resolveUploadPath(rel: string | null | undefined): string | null {
  if (!rel) return null;
  const abs = path.resolve(uploadsDir, rel);
  const relToRoot = path.relative(uploadsDir, abs);
  if (!relToRoot || relToRoot.startsWith('..') || path.isAbsolute(relToRoot)) return null;
  return abs;
}

/**
 * Call AFTER the document rows were deleted and committed: removes each file only if no
 * remaining loan_documents row still references the same storage path.
 */
export async function removeUnreferencedFiles(relPaths: Array<string | null | undefined>): Promise<void> {
  const unique = [...new Set(relPaths.filter((p): p is string => Boolean(p)))];
  if (unique.length === 0) return;
  const db = await getDb();
  for (const rel of unique) {
    try {
      const refs = await db.query<{ n: string }>(
        `SELECT COUNT(*)::text AS n FROM loan_documents WHERE storage_rel_path = $1`,
        [rel]
      );
      if (Number(refs.rows[0]?.n ?? 0) > 0) continue; // still used by another document
      const abs = resolveUploadPath(rel);
      if (abs && fs.existsSync(abs)) fs.unlinkSync(abs);
    } catch (err) {
      // The records are already gone; a leftover file is harmless, a crash is not.
      console.error('Could not remove uploaded file:', (err as Error)?.message ?? 'unknown');
    }
  }
}

/** Sends HttpError as JSON; anything else is logged and returned as a generic 500. */
export function sendError(res: import('express').Response, err: unknown, logLabel: string, fallback: string): void {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, ...err.extra });
    return;
  }
  console.error(`${logLabel}:`, err);
  res.status(500).json({ error: fallback });
}
