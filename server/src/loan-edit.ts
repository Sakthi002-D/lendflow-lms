// LendFlow LMS — editing an existing loan (corrections), with impact preview and audit trail.
//
// An edit is a CORRECTION: the loan is recalculated as if the corrected details had been entered
// from the start. Interest is still computed by engine.ts (unchanged). Payments, top-ups and
// receipts are never created, deleted or re-amounted by an edit; only the loan row and its single
// DISBURSEMENT entry (initial principal / loan date) change, then balances are recomputed.

import { Temporal } from 'temporal-polyfill';
import type { Db } from './db.js';
import { computeLoanMetrics, round2, settledState } from './engine.js';
import type { ComputedLoan, LoanRow, TransactionRow } from './engine.js';
import { HttpError, parseAmount, parseIsoDate, parseRate, recalculateLoanPrincipalState, text } from './ledger-ops.js';
import { SECURITY_ASSET_TYPES } from './pan.js';
import type { SecurityAssetType } from './pan.js';

export type EditField =
  | 'principal_amount'
  | 'disbursement_date'
  | 'monthly_interest_rate'
  | 'interest_type'
  | 'due_day'
  | 'maturity_date'
  | 'loan_category'
  | 'asset_type'
  | 'property_identifier'
  | 'collateral_value'
  | 'collateral_note'
  | 'notes';

const FIELDS: Record<EditField, { label: string; financial: boolean }> = {
  principal_amount: { label: 'Principal (initial disbursement)', financial: true },
  disbursement_date: { label: 'Loan date', financial: true },
  monthly_interest_rate: { label: 'Monthly interest rate (%)', financial: true },
  interest_type: { label: 'Interest type', financial: true },
  due_day: { label: 'Due day of month', financial: true },
  maturity_date: { label: 'Maturity date', financial: false },
  loan_category: { label: 'Loan type', financial: false },
  asset_type: { label: 'Collateral type', financial: false },
  property_identifier: { label: 'Collateral ID', financial: false },
  collateral_value: { label: 'Collateral value', financial: false },
  collateral_note: { label: 'Collateral details', financial: false },
  notes: { label: 'Notes', financial: false },
};

export interface FieldChange {
  field: EditField;
  label: string;
  financial: boolean;
  old_value: string;
  new_value: string;
}

export interface LoanSnapshot {
  status: string;
  health_status: string;
  principal_disbursed: number;
  principal_outstanding: number;
  accrued_interest_unpaid: number;
  total_outstanding: number;
  advance_interest_credit: number;
  total_interest_paid: number;
  interest_charged_to_date: number;
  next_due_date: string | null;
  next_due_amount: number;
  overdue_cycles_count: number;
  first_due_date: string | null;
}

export interface EditPreview {
  loan_id: number;
  loan_code: string;
  changes: FieldChange[];
  financial: boolean;
  before: LoanSnapshot;
  after: LoanSnapshot;
  warnings: string[];
  unchanged_records: { payments: number; top_ups: number };
}

interface LoadedLoan {
  loan: LoanRow;
  txs: TransactionRow[];
  disb: TransactionRow;
}

const money = (n: number) => round2(n).toFixed(2);

async function loadLoan(db: Db, loanId: number): Promise<LoadedLoan> {
  const loanRes = await db.query<LoanRow>(`SELECT * FROM loans WHERE id = $1`, [loanId]);
  if (loanRes.rows.length === 0) throw new HttpError(404, 'Loan not found');
  const txs = (await db.query<TransactionRow>(
    `SELECT * FROM transactions WHERE loan_id = $1 AND reversed_at = '' ORDER BY tx_date ASC, id ASC`,
    [loanId]
  )).rows;
  const disb = txs.find((t) => t.tx_type === 'DISBURSEMENT');
  if (!disb) throw new HttpError(409, 'This loan has no disbursement entry, so it cannot be edited safely.');
  return { loan: loanRes.rows[0], txs, disb };
}

/** Current value of each editable field, as the canonical string used for comparison and audit. */
function currentValues(l: LoadedLoan): Record<EditField, string> {
  return {
    principal_amount: money(Number(l.disb.principal_component)),
    disbursement_date: l.loan.disbursement_date,
    monthly_interest_rate: String(Number(l.loan.monthly_interest_rate)),
    interest_type: l.loan.interest_type,
    due_day: String(l.loan.due_day),
    maturity_date: l.loan.maturity_date || '',
    loan_category: l.loan.loan_category === 'SECURED' ? 'SECURED' : 'UNSECURED',
    asset_type: l.loan.asset_type || 'NONE',
    property_identifier: l.loan.property_identifier || '',
    collateral_value: money(Number(l.loan.collateral_value || 0)),
    collateral_note: l.loan.collateral_note || '',
    notes: l.loan.notes || '',
  };
}

/** Validates the requested values and returns the canonical new value of every field. */
function proposedValues(l: LoadedLoan, input: Record<string, unknown>): Record<EditField, string> {
  const cur = currentValues(l);
  const next = { ...cur };
  const has = (k: EditField) => Object.prototype.hasOwnProperty.call(input, k) && input[k] !== undefined;

  if (has('principal_amount')) {
    const p = parseAmount(input.principal_amount, null);
    if (p === null || p <= 0) throw new HttpError(400, 'Principal must be a positive amount.');
    next.principal_amount = money(p);
  }
  if (has('disbursement_date')) {
    const d = parseIsoDate(input.disbursement_date);
    if (!d) throw new HttpError(400, 'Loan date must be a valid date (YYYY-MM-DD).');
    next.disbursement_date = d.toString();
  }
  if (has('monthly_interest_rate')) {
    const r = parseRate(input.monthly_interest_rate);
    if (r === null) throw new HttpError(400, 'Monthly interest rate must be between 0 and 100%.');
    next.monthly_interest_rate = String(r);
  }
  if (has('interest_type')) {
    if (input.interest_type !== 'REDUCING' && input.interest_type !== 'FIXED') {
      throw new HttpError(400, 'Interest type must be REDUCING or FIXED.');
    }
    next.interest_type = input.interest_type;
  }
  if (has('due_day')) {
    const d = Number(input.due_day);
    if (!Number.isInteger(d) || d < 1 || d > 31) throw new HttpError(400, 'Due day must be a whole number from 1 to 31.');
    next.due_day = String(d);
  }
  if (has('maturity_date')) {
    const raw = text(input.maturity_date, 10);
    if (raw && !parseIsoDate(raw)) throw new HttpError(400, 'Maturity date must be a valid date (YYYY-MM-DD).');
    next.maturity_date = raw;
  }
  if (has('loan_category')) {
    if (input.loan_category !== 'SECURED' && input.loan_category !== 'UNSECURED') {
      throw new HttpError(400, 'Loan type must be SECURED or UNSECURED.');
    }
    next.loan_category = input.loan_category;
  }
  if (has('asset_type')) next.asset_type = text(input.asset_type, 40);
  if (has('property_identifier')) next.property_identifier = text(input.property_identifier, 200);
  if (has('collateral_value')) {
    const v = parseAmount(input.collateral_value, 0);
    if (v === null) throw new HttpError(400, 'Collateral value must be a valid amount.');
    next.collateral_value = money(v);
  }
  if (has('collateral_note')) next.collateral_note = text(input.collateral_note);
  if (has('notes')) next.notes = text(input.notes);

  // Same classification rules as loan creation.
  if (next.loan_category === 'UNSECURED') {
    next.asset_type = 'NONE';
    next.property_identifier = '';
    next.collateral_value = money(0);
  } else if (!SECURITY_ASSET_TYPES.includes(next.asset_type as SecurityAssetType)) {
    if (next.asset_type && next.asset_type !== 'NONE') throw new HttpError(400, 'Unknown collateral type.');
    next.asset_type = 'PROPERTY_MORTGAGE';
  }

  // Dates must still fit the recorded history. Checked only for the fields being changed, so an
  // older inconsistency (e.g. a payment dated before the loan) does not block unrelated edits.
  const dateChanged = next.disbursement_date !== cur.disbursement_date;
  const principalChanged = next.principal_amount !== cur.principal_amount;
  const otherTxs = l.txs.filter((t) => t.id !== l.disb.id);
  const firstOther = otherTxs.reduce<string | null>((m, t) => (m === null || t.tx_date < m ? t.tx_date : m), null);
  if ((dateChanged || principalChanged) && firstOther && next.disbursement_date > firstOther) {
    throw new HttpError(
      400,
      `Loan date cannot be after the first recorded payment or top-up (${firstOther}). Delete or correct that entry first.`
    );
  }
  const maturityChanged = next.maturity_date !== cur.maturity_date;
  if ((maturityChanged || dateChanged) && next.maturity_date && next.maturity_date < next.disbursement_date) {
    throw new HttpError(400, 'Maturity date must be on or after the loan date.');
  }
  return next;
}

/** Applies the proposed values to in-memory copies of the loan and its entries. */
function applyInMemory(
  l: LoadedLoan,
  next: Record<EditField, string>,
  today: Temporal.PlainDate
): { loan: LoanRow; txs: TransactionRow[] } {
  const principal = Number(next.principal_amount);
  const txs = l.txs
    .map((t) =>
      t.id === l.disb.id
        ? { ...t, tx_date: next.disbursement_date, principal_component: principal, total_amount: principal }
        : { ...t }
    )
    .sort((a, b) => (a.tx_date === b.tx_date ? a.id - b.id : a.tx_date.localeCompare(b.tx_date)));

  const principalChanged = next.principal_amount !== currentValues(l).principal_amount;
  const dateChanged = next.disbursement_date !== l.loan.disbursement_date;

  // Principal timeline must never go negative (same rule as payments). Only enforced when the
  // principal or loan date changes; other edits leave the recorded history exactly as it is.
  const enforceTimeline = principalChanged || dateChanged;
  let disbursed = 0;
  let outstanding = 0;
  for (const t of txs) {
    const p = Number(t.principal_component);
    if (t.tx_type === 'DISBURSEMENT' || t.tx_type === 'TOP_UP') {
      disbursed = round2(disbursed + p);
      outstanding = round2(outstanding + p);
    } else {
      const before = outstanding;
      outstanding = round2(outstanding - p);
      if (enforceTimeline && outstanding < -0.009) {
        throw new HttpError(
          400,
          `Not possible: the principal repayment of ${round2(p)} on ${t.tx_date} would be more than ` +
            `the principal outstanding on that date (${before}) after this change.`
        );
      }
    }
  }

  const loan: LoanRow = {
    ...l.loan,
    // Principal is only recalculated when it is being corrected; otherwise the stored figures stand.
    principal_disbursed: enforceTimeline ? disbursed : l.loan.principal_disbursed,
    principal_outstanding: enforceTimeline ? Math.max(0, outstanding) : l.loan.principal_outstanding,
    disbursement_date: next.disbursement_date,
    monthly_interest_rate: Number(next.monthly_interest_rate),
    interest_type: next.interest_type as LoanRow['interest_type'],
    due_day: Number(next.due_day),
    maturity_date: next.maturity_date,
    loan_category: next.loan_category as LoanRow['loan_category'],
    asset_type: next.asset_type,
    property_identifier: next.property_identifier,
    collateral_value: Number(next.collateral_value),
    collateral_note: next.collateral_note,
    notes: next.notes,
  };
  // A financial change can settle or reopen a loan; same closing rule as recalculateLoanPrincipalState.
  const financialChange = (Object.keys(FIELDS) as EditField[]).some((f) => FIELDS[f].financial && next[f] !== currentValues(l)[f]);
  if (financialChange) {
    const state = settledState(loan, txs, today);
    loan.status = state.status;
    loan.closed_date = state.closed_date;
  }
  return { loan, txs };
}

function snapshot(m: ComputedLoan, today: Temporal.PlainDate): LoanSnapshot {
  const todayIso = today.toString();
  return {
    status: m.status,
    health_status: m.health_status,
    principal_disbursed: m.principal_disbursed,
    principal_outstanding: m.principal_outstanding,
    accrued_interest_unpaid: m.accrued_interest_unpaid,
    total_outstanding: m.total_outstanding,
    advance_interest_credit: m.advance_interest_credit,
    total_interest_paid: m.total_interest_paid,
    interest_charged_to_date: round2(m.cycles.filter((c) => c.due_date <= todayIso).reduce((s, c) => s + c.interest_amount, 0)),
    next_due_date: m.next_due_date,
    next_due_amount: m.next_due_amount,
    overdue_cycles_count: m.overdue_cycles_count,
    first_due_date: m.cycles[0]?.due_date ?? null,
  };
}

function buildWarnings(changes: FieldChange[], before: LoanSnapshot, after: LoanSnapshot, fmt: (n: number) => string): string[] {
  const w: string[] = [];
  const changed = new Set(changes.map((c) => c.field));
  if (changed.has('principal_amount') || changed.has('disbursement_date')) {
    w.push('The disbursement entry is corrected and every receipt\'s "balance after" is recalculated. Payment and top-up amounts stay exactly as recorded.');
  }
  if (changed.has('disbursement_date') || changed.has('due_day')) {
    w.push(`Interest periods and due dates move (first due date ${before.first_due_date ?? '—'} → ${after.first_due_date ?? '—'}).`);
  }
  const charged = round2(after.interest_charged_to_date - before.interest_charged_to_date);
  if (Math.abs(charged) >= 0.01) {
    w.push(
      `Interest charged up to today changes by ${charged > 0 ? '+' : '−'}${fmt(Math.abs(charged))} ` +
        `(${fmt(before.interest_charged_to_date)} → ${fmt(after.interest_charged_to_date)}). This applies to the whole loan, including past periods.`
    );
  }
  if (after.advance_interest_credit > before.advance_interest_credit + 0.009) {
    w.push(`Interest already received would exceed interest due by ${fmt(after.advance_interest_credit)}; it is shown as interest paid in advance.`);
  }
  if (before.status !== after.status) {
    w.push(`Loan status changes from ${before.status} to ${after.status}.`);
  }
  return w;
}

export async function previewLoanEdit(
  db: Db,
  loanId: number,
  input: Record<string, unknown>,
  today: Temporal.PlainDate,
  upcomingDays: number,
  currencySymbol: string
): Promise<EditPreview & { next: Record<EditField, string> }> {
  const loaded = await loadLoan(db, loanId);
  const cur = currentValues(loaded);
  const next = proposedValues(loaded, input);
  const changes: FieldChange[] = (Object.keys(FIELDS) as EditField[])
    .filter((f) => cur[f] !== next[f])
    .map((f) => ({ field: f, label: FIELDS[f].label, financial: FIELDS[f].financial, old_value: cur[f], new_value: next[f] }));

  if (next.disbursement_date !== cur.disbursement_date && next.disbursement_date > today.toString()) {
    throw new HttpError(400, `Loan date cannot be in the future (today is ${today.toString()}).`);
  }
  const sim = applyInMemory(loaded, next, today);
  const before = snapshot(computeLoanMetrics(loaded.loan, loaded.txs, today, upcomingDays), today);
  const after = snapshot(computeLoanMetrics(sim.loan, sim.txs, today, upcomingDays), today);
  const fmt = (n: number) => `${currencySymbol}${round2(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

  return {
    loan_id: loanId,
    loan_code: loaded.loan.loan_code,
    changes,
    financial: changes.some((c) => c.financial),
    before,
    after,
    warnings: buildWarnings(changes, before, after, fmt),
    unchanged_records: {
      payments: loaded.txs.filter((t) => t.tx_type === 'REPAYMENT' || t.tx_type === 'WAIVER').length,
      top_ups: loaded.txs.filter((t) => t.tx_type === 'TOP_UP').length,
    },
    next,
  };
}

/** Writes the edit (call inside writeTransaction, after previewLoanEdit on the same tx). */
export async function applyLoanEdit(
  tx: Db,
  preview: EditPreview & { next: Record<EditField, string> },
  changedBy: string,
  reason: string
): Promise<void> {
  const { next, loan_id: loanId, loan_code: loanCode, changes } = preview;
  await tx.query(
    `UPDATE loans SET
       disbursement_date = $1, monthly_interest_rate = $2, interest_type = $3, due_day = $4,
       maturity_date = $5, loan_category = $6, asset_type = $7, property_identifier = $8,
       collateral_value = $9, collateral_note = $10, notes = $11
     WHERE id = $12`,
    [
      next.disbursement_date,
      Number(next.monthly_interest_rate),
      next.interest_type,
      Number(next.due_day),
      next.maturity_date,
      next.loan_category,
      next.asset_type,
      next.property_identifier,
      Number(next.collateral_value),
      next.collateral_note,
      next.notes,
      loanId,
    ]
  );

  const changed = new Set(changes.map((c) => c.field));
  if (changed.has('principal_amount') || changed.has('disbursement_date')) {
    await tx.query(
      `UPDATE transactions SET tx_date = $1, principal_component = $2, total_amount = $2
       WHERE loan_id = $3 AND tx_type = 'DISBURSEMENT'`,
      [next.disbursement_date, Number(next.principal_amount), loanId]
    );
  }
  // Any financial change: refresh balances and the open / closed status with the closing rule.
  if (changes.some((c) => c.financial)) await recalculateLoanPrincipalState(tx, loanId);

  for (const c of changes) {
    await tx.query(
      `INSERT INTO loan_change_log (loan_id, loan_code, changed_by, field, old_value, new_value, reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [loanId, loanCode, changedBy, c.field, c.old_value, c.new_value, reason]
    );
  }
}

export function fieldLabel(field: string): string {
  return (FIELDS as Record<string, { label: string }>)[field]?.label ?? field;
}
