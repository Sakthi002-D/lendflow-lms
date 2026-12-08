import { Temporal } from 'temporal-polyfill';

export interface LoanRow {
  id: number;
  loan_code: string;
  client_id: number;
  client_name?: string;
  client_phone?: string;
  client_code?: string;
  principal_disbursed: string | number;
  principal_outstanding: string | number;
  monthly_interest_rate: string | number;
  interest_type: 'REDUCING' | 'FIXED';
  disbursement_date: string;
  due_day: number;
  maturity_date: string;
  collateral_note: string;
  loan_category?: 'SECURED' | 'UNSECURED';
  asset_type?: string;
  property_identifier?: string;
  collateral_value?: string | number;
  ltv_limit_percent?: string | number;
  cibil_score_at_disbursement?: number;
  policy_override?: boolean;
  override_reason?: string;
  status: 'ACTIVE' | 'CLOSED';
  closed_date: string;
  notes: string;
}

export interface TransactionRow {
  id: number;
  receipt_no: string;
  loan_id: number;
  loan_code?: string;
  client_id: number;
  client_name?: string;
  client_phone?: string;
  tx_type: 'DISBURSEMENT' | 'REPAYMENT' | 'TOP_UP' | 'WAIVER';
  tx_date: string;
  total_amount: string | number;
  interest_component: string | number;
  principal_component: string | number;
  payment_mode: string;
  reference_no: string;
  balance_principal_after: string | number;
  notes: string;
  created_at?: string;
  /** Set when the receipt was reversed. A reversed entry stays on record but no longer counts. */
  reversed_at?: string;
  reversed_by?: string;
  reversal_reason?: string;
}

export interface InterestCycle {
  cycle_no: number;
  period_start: string;
  due_date: string;
  principal_basis: number;
  interest_amount: number;
  /** Days in this period, and in the full month it is measured against. */
  period_days: number;
  month_days: number;
  /** True when interest is charged for part of a month (period_days / month_days). */
  pro_rata: boolean;
  /** Display only (does not affect interest): principal owed at the period start and at its due date,
   *  and principal repaid / topped up inside the period (after the start, up to and including the due date). */
  opening_principal: number;
  principal_repaid: number;
  top_up: number;
  closing_principal: number;
  paid_amount: number;
  unpaid_amount: number;
  status: 'PAID' | 'OVERDUE' | 'DUE_TODAY' | 'UPCOMING';
  days_delta: number; // positive = days overdue, negative = days until due, 0 = due today
}

export interface ComputedLoan
  extends Omit<
    LoanRow,
    | 'principal_disbursed'
    | 'principal_outstanding'
    | 'monthly_interest_rate'
    | 'collateral_value'
    | 'ltv_limit_percent'
    | 'cibil_score_at_disbursement'
    | 'policy_override'
    | 'override_reason'
    | 'loan_category'
  > {
  loan_category: 'SECURED' | 'UNSECURED';
  asset_type: string;
  property_identifier: string;
  collateral_value: number;
  current_ltv_pct: number;
  principal_disbursed: number;
  principal_outstanding: number;
  monthly_interest_rate: number;
  annual_interest_rate: number;
  accrued_interest_unpaid: number;
  advance_interest_credit: number;
  total_outstanding: number;
  total_interest_paid: number;
  total_principal_repaid: number;
  next_due_date: string | null;
  next_due_amount: number;
  overdue_cycles_count: number;
  max_days_overdue: number;
  health_status: 'CLOSED' | 'OVERDUE' | 'DUE_TODAY' | 'DUE_SOON' | 'CURRENT';
  cycles: InterestCycle[];
}

export interface LedgerEntry {
  id: string;
  date: string;
  loan_id: number;
  loan_code: string;
  entry_type: 'DISBURSEMENT' | 'TOP_UP' | 'INTEREST_ACCRUAL' | 'REPAYMENT' | 'WAIVER';
  particulars: string;
  receipt_no: string;
  payment_mode: string;
  debit: number; // increases borrower's payable balance
  credit: number; // decreases borrower's payable balance
  interest_part: number;
  principal_part: number;
  running_principal: number;
  running_interest: number;
  running_total: number;
  tx_id?: number;
  /** Reversed receipt: shown for the record, adds nothing to the balances. */
  reversed?: boolean;
}

export interface ReminderItem {
  reminder_key: string;
  category: 'OVERDUE' | 'DUE_TODAY' | 'UPCOMING' | 'MATURITY';
  severity: 'critical' | 'warning' | 'info';
  loan_id: number;
  loan_code: string;
  client_id: number;
  client_name: string;
  client_phone: string;
  due_date: string;
  amount_due: number;
  principal_outstanding: number;
  days_overdue: number;
  days_until_due: number;
  title: string;
  message: string;
  log_status: 'UNREAD' | 'READ' | 'SNOOZED' | 'DISMISSED';
  snoozed_until: string;
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function getTodayPlainDate(overrideIso?: string): Temporal.PlainDate {
  if (overrideIso && /^\d{4}-\d{2}-\d{2}$/.test(overrideIso)) {
    return Temporal.PlainDate.from(overrideIso);
  }
  return Temporal.Now.plainDateISO();
}

/** True when the loan has its own due day (different from the loan date's day). */
export function usesDueDay(startDate: Temporal.PlainDate, dueDay: number): boolean {
  return Boolean(dueDay) && dueDay !== startDate.day;
}

/** Whole days from a to b. */
export function daysBetween(a: Temporal.PlainDate, b: Temporal.PlainDate): number {
  return a.until(b, { largestUnit: 'days' }).days;
}

/**
 * Due date of month `cycleNo`.
 * - Due day same as the loan day (all loans so far): loan date + n months, as before.
 * - Own due day: month 1 ends on the first such day after the loan date (a part month, charged by
 *   days), then every month on that day. Day 29-31 falls back to the month's last day.
 */
export function computeCycleDueDate(
  startDate: Temporal.PlainDate,
  dueDay: number,
  cycleNo: number
): Temporal.PlainDate {
  if (!usesDueDay(startDate, dueDay)) {
    return startDate.add({ months: cycleNo }, { overflow: 'constrain' });
  }
  const day = Math.min(Math.max(dueDay, 1), 31);
  let first = startDate.with({ day }, { overflow: 'constrain' });
  if (Temporal.PlainDate.compare(first, startDate) <= 0) {
    first = startDate.add({ months: 1 }, { overflow: 'constrain' }).with({ day }, { overflow: 'constrain' });
  }
  if (cycleNo === 1) return first;
  return first.add({ months: cycleNo - 1 }, { overflow: 'constrain' }).with({ day }, { overflow: 'constrain' });
}

/** Date the principal was fully repaid (and is still 0), or null while principal is owed. */
export function findPayoffDate(sortedTxs: TransactionRow[]): string | null {
  let running = 0;
  let payoff: string | null = null;
  let sawPrincipal = false;
  for (const t of sortedTxs) {
    const p = Number(t.principal_component);
    if (t.tx_type === 'DISBURSEMENT' || t.tx_type === 'TOP_UP') {
      sawPrincipal = true;
      running = round2(running + p);
      payoff = null;
    } else if ((t.tx_type === 'REPAYMENT' || t.tx_type === 'WAIVER') && p > 0) {
      running = round2(Math.max(0, running - p));
      if (running <= 0.009 && payoff === null) payoff = t.tx_date;
    }
  }
  return sawPrincipal && running <= 0.009 ? payoff : null;
}

/** Receipts that still count (reversed ones stay on record but are ignored). */
export const liveTransactions = (txs: TransactionRow[]) => txs.filter((t) => !t.reversed_at);

/** Schedule display: principal owed at both ends of a period and what moved inside it. Not used for interest. */
function periodMovements(loan: LoanRow, txs: TransactionRow[], startIso: string, endIso: string) {
  let repaid = 0;
  let topUp = 0;
  for (const tx of txs) {
    if (tx.tx_date > startIso && tx.tx_date <= endIso) {
      const p = Number(tx.principal_component);
      if (tx.tx_type === 'REPAYMENT' || tx.tx_type === 'WAIVER') repaid = round2(repaid + p);
      else if (tx.tx_type === 'TOP_UP') topUp = round2(topUp + p);
    }
  }
  return {
    opening_principal: getPrincipalAtDate(loan, txs, startIso).reducingPrincipal,
    principal_repaid: repaid,
    top_up: topUp,
    closing_principal: getPrincipalAtDate(loan, txs, endIso).reducingPrincipal,
  };
}

function getPrincipalAtDate(
  loan: LoanRow,
  txs: TransactionRow[],
  targetDateIso: string
): { reducingPrincipal: number; fixedPrincipal: number } {
  if (txs.length === 0) {
    const init = Number(loan.principal_disbursed);
    return { reducingPrincipal: init, fixedPrincipal: init };
  }
  let reducing = 0;
  let fixed = 0;
  let sawDisbursement = false;

  for (const tx of txs) {
    if (tx.tx_date <= targetDateIso) {
      const p = Number(tx.principal_component);
      if (tx.tx_type === 'DISBURSEMENT') {
        sawDisbursement = true;
        reducing = round2(reducing + p);
        fixed = round2(fixed + p);
      } else if (tx.tx_type === 'TOP_UP') {
        reducing = round2(reducing + p);
        fixed = round2(fixed + p);
      } else if (tx.tx_type === 'REPAYMENT' || tx.tx_type === 'WAIVER') {
        reducing = round2(Math.max(0, reducing - p));
      }
    }
  }

  if (!sawDisbursement) {
    const init = Number(loan.principal_disbursed);
    return { reducingPrincipal: init, fixedPrincipal: init };
  }
  return { reducingPrincipal: reducing, fixedPrincipal: fixed };
}

export function computeLoanMetrics(
  loan: LoanRow,
  loanTxs: TransactionRow[],
  today: Temporal.PlainDate,
  upcomingDays = 7
): ComputedLoan {
  const sortedTxs = liveTransactions(loanTxs).sort((a, b) =>
    a.tx_date === b.tx_date ? a.id - b.id : a.tx_date.localeCompare(b.tx_date)
  );

  const startDate = Temporal.PlainDate.from(loan.disbursement_date);
  const stopDate =
    loan.status === 'CLOSED' && loan.closed_date
      ? Temporal.PlainDate.from(loan.closed_date)
      : today;

  const monthlyRate = Number(loan.monthly_interest_rate);
  const principalDisbursed = round2(Number(loan.principal_disbursed));
  const principalOutstanding =
    loan.status === 'CLOSED' ? 0 : round2(Number(loan.principal_outstanding));

  let totalInterestPaid = 0;
  let totalInterestWaived = 0;
  let totalPrincipalRepaid = 0;

  for (const tx of sortedTxs) {
    if (tx.tx_type === 'REPAYMENT') {
      totalInterestPaid = round2(totalInterestPaid + Number(tx.interest_component));
      totalPrincipalRepaid = round2(totalPrincipalRepaid + Number(tx.principal_component));
    } else if (tx.tx_type === 'WAIVER') {
      totalInterestWaived = round2(totalInterestWaived + Number(tx.interest_component));
      totalPrincipalRepaid = round2(totalPrincipalRepaid + Number(tx.principal_component));
    }
  }

  const rawCycles: Array<{
    cycle_no: number;
    period_start: string;
    due_date: Temporal.PlainDate;
    principal_basis: number;
    interest_amount: number;
    period_days: number;
    month_days: number;
    pro_rata: boolean;
  }> = [];

  // Interest stops on the day the principal is fully repaid (that month is charged by days).
  // Older closed loans without a repayment that clears the principal keep their closed date.
  const payoffIso = findPayoffDate(sortedTxs);
  const endIso = payoffIso ?? (loan.status === 'CLOSED' && loan.closed_date ? loan.closed_date : null);
  const endDate = endIso ? Temporal.PlainDate.from(endIso) : null;
  const ownDueDay = usesDueDay(startDate, loan.due_day);

  // Generate monthly billing cycles from disbursement up to the end date (+ 1 upcoming cycle if ACTIVE)
  let k = 1;
  let prevBoundary = startDate;
  const maxCyclesGuard = 240; // 20 years safety cap

  while (k <= maxCyclesGuard) {
    const fullDue = computeCycleDueDate(startDate, loan.due_day, k);
    const periodStartIso = prevBoundary.toString();
    let dueDate = fullDue;
    // A normal month is measured from the period start; month 1 with an own due day is measured
    // against a full month from the loan date.
    const monthDays =
      k === 1 && ownDueDay
        ? daysBetween(startDate, startDate.add({ months: 1 }, { overflow: 'constrain' }))
        : daysBetween(prevBoundary, fullDue);
    let periodDays = daysBetween(prevBoundary, fullDue);

    if (endDate) {
      if (Temporal.PlainDate.compare(prevBoundary, endDate) >= 0) break;
      if (Temporal.PlainDate.compare(fullDue, endDate) > 0) {
        dueDate = endDate; // part month up to the payoff / closing day
        periodDays = daysBetween(prevBoundary, endDate);
      }
    } else if (loan.status === 'CLOSED') {
      if (Temporal.PlainDate.compare(dueDate, stopDate) > 0) {
        break;
      }
    } else {
      // For ACTIVE loans: include all cycles with due_date <= today, plus the single current cycle whose period_start <= today < due_date
      if (Temporal.PlainDate.compare(prevBoundary, today) > 0) {
        break;
      }
    }

    const proRata = periodDays !== monthDays;
    const { reducingPrincipal, fixedPrincipal } = getPrincipalAtDate(loan, sortedTxs, periodStartIso);
    const basis = loan.interest_type === 'FIXED' ? fixedPrincipal : reducingPrincipal;
    const fullInterest = basis * (monthlyRate / 100);
    const interestAmt = basis > 0 ? round2(proRata ? (fullInterest * periodDays) / monthDays : fullInterest) : 0;

    if (interestAmt > 0 || loan.status === 'ACTIVE') {
      rawCycles.push({
        cycle_no: k,
        period_start: periodStartIso,
        due_date: dueDate,
        principal_basis: basis,
        interest_amount: interestAmt,
        period_days: periodDays,
        month_days: monthDays,
        pro_rata: proRata,
      });
    }

    // If this cycle's due_date is already in the future (> today), we have captured the next upcoming cycle; stop
    if (!endDate && loan.status === 'ACTIVE' && Temporal.PlainDate.compare(dueDate, today) > 0) {
      break;
    }

    prevBoundary = dueDate;
    k += 1;
  }

  // FIFO allocation of paid + waived interest across cycles
  let remainingInterestCredit = round2(totalInterestPaid + totalInterestWaived);
  const cycles: InterestCycle[] = [];

  for (const rc of rawCycles) {
    const paidForCycle = round2(Math.min(rc.interest_amount, remainingInterestCredit));
    remainingInterestCredit = round2(Math.max(0, remainingInterestCredit - paidForCycle));
    const unpaidForCycle = round2(Math.max(0, rc.interest_amount - paidForCycle));

    const cmp = Temporal.PlainDate.compare(rc.due_date, today);
    let status: InterestCycle['status'];
    let daysDelta = 0;

    if (unpaidForCycle <= 0.009) {
      status = 'PAID';
      daysDelta = 0;
    } else if (cmp < 0) {
      status = 'OVERDUE';
      daysDelta = today.since(rc.due_date, { largestUnit: 'days' }).days;
    } else if (cmp === 0) {
      status = 'DUE_TODAY';
      daysDelta = 0;
    } else {
      status = 'UPCOMING';
      daysDelta = -rc.due_date.since(today, { largestUnit: 'days' }).days;
    }

    cycles.push({
      cycle_no: rc.cycle_no,
      period_start: rc.period_start,
      due_date: rc.due_date.toString(),
      principal_basis: rc.principal_basis,
      interest_amount: rc.interest_amount,
      period_days: rc.period_days,
      month_days: rc.month_days,
      pro_rata: rc.pro_rata,
      ...periodMovements(loan, sortedTxs, rc.period_start, rc.due_date.toString()),
      paid_amount: paidForCycle,
      unpaid_amount: unpaidForCycle,
      status,
      days_delta: daysDelta,
    });
  }

  const accruedInterestUnpaid =
    loan.status === 'CLOSED'
      ? 0
      : round2(
          cycles
            .filter((c) => c.status === 'OVERDUE' || c.status === 'DUE_TODAY')
            .reduce((sum, c) => sum + c.unpaid_amount, 0)
        );

  const overdueCycles = cycles.filter((c) => c.status === 'OVERDUE');
  const dueTodayCycles = cycles.filter((c) => c.status === 'DUE_TODAY');
  const upcomingCycle = cycles.find((c) => c.status === 'UPCOMING');

  const maxDaysOverdue = overdueCycles.reduce((m, c) => Math.max(m, c.days_delta), 0);

  let nextDueDate: string | null = null;
  let nextDueAmount = 0;

  if (loan.status === 'ACTIVE') {
    if (overdueCycles.length > 0 || dueTodayCycles.length > 0) {
      const earliestUnpaid = [...overdueCycles, ...dueTodayCycles][0];
      nextDueDate = earliestUnpaid.due_date;
      nextDueAmount = accruedInterestUnpaid;
    } else if (upcomingCycle) {
      nextDueDate = upcomingCycle.due_date;
      nextDueAmount = upcomingCycle.unpaid_amount;
    }
  }

  let healthStatus: ComputedLoan['health_status'] = 'CURRENT';
  if (loan.status === 'CLOSED') {
    healthStatus = 'CLOSED';
  } else if (overdueCycles.length > 0) {
    healthStatus = 'OVERDUE';
  } else if (dueTodayCycles.length > 0) {
    healthStatus = 'DUE_TODAY';
  } else if (upcomingCycle && Math.abs(upcomingCycle.days_delta) <= upcomingDays) {
    healthStatus = 'DUE_SOON';
  }

  const resolvedCategory: 'SECURED' | 'UNSECURED' =
    loan.loan_category === 'SECURED' ? 'SECURED' : 'UNSECURED';
  const resolvedCollateralVal =
    resolvedCategory === 'SECURED' ? round2(Math.max(0, Number(loan.collateral_value || 0))) : 0;
  // Retired CIBIL / eligibility columns stay in the database but are not part of the result.
  const {
    ltv_limit_percent: _ltv,
    cibil_score_at_disbursement: _cibil,
    policy_override: _po,
    override_reason: _or,
    ...loanFields
  } = loan;
  const currentLtvPct =
    resolvedCategory === 'SECURED' && resolvedCollateralVal > 0
      ? round2((principalOutstanding / resolvedCollateralVal) * 100)
      : 0;

  return {
    ...loanFields,
    loan_category: resolvedCategory,
    asset_type: loan.asset_type || (resolvedCategory === 'SECURED' ? 'PROPERTY_MORTGAGE' : 'NONE'),
    property_identifier: loan.property_identifier || '',
    collateral_value: resolvedCollateralVal,
    current_ltv_pct: currentLtvPct,
    principal_disbursed: principalDisbursed,
    principal_outstanding: principalOutstanding,
    monthly_interest_rate: monthlyRate,
    annual_interest_rate: round2(monthlyRate * 12),
    accrued_interest_unpaid: accruedInterestUnpaid,
    advance_interest_credit: remainingInterestCredit,
    total_outstanding: round2(principalOutstanding + accruedInterestUnpaid),
    total_interest_paid: totalInterestPaid,
    total_principal_repaid: totalPrincipalRepaid,
    next_due_date: nextDueDate,
    next_due_amount: nextDueAmount,
    overdue_cycles_count: overdueCycles.length,
    max_days_overdue: maxDaysOverdue,
    health_status: healthStatus,
    cycles,
  };
}

// ---------------------------------------------------------------------------
// Closing, interest limits and settlement (all built on computeLoanMetrics)
// ---------------------------------------------------------------------------

const sumInterestCredit = (txs: TransactionRow[]) =>
  round2(
    liveTransactions(txs)
      .filter((t) => t.tx_type === 'REPAYMENT' || t.tx_type === 'WAIVER')
      .reduce((s, t) => s + Number(t.interest_component), 0)
  );

/** Principal still owed according to the receipts. */
export function principalFromTransactions(txs: TransactionRow[]): { lent: number; owed: number } {
  let lent = 0;
  let owed = 0;
  for (const t of liveTransactions(txs)) {
    const p = Number(t.principal_component);
    if (t.tx_type === 'DISBURSEMENT' || t.tx_type === 'TOP_UP') {
      lent = round2(lent + p);
      owed = round2(owed + p);
    } else if (t.tx_type === 'REPAYMENT' || t.tx_type === 'WAIVER') {
      owed = round2(Math.max(0, owed - p));
    }
  }
  return { lent, owed };
}

/** Months worked out as if the loan were still open (so nothing is hidden by a CLOSED status). */
function openCycles(loan: LoanRow, txs: TransactionRow[], today: Temporal.PlainDate): InterestCycle[] {
  return computeLoanMetrics({ ...loan, status: 'ACTIVE', closed_date: '' }, txs, today, 0).cycles;
}

/**
 * Loan status by the closing rule: CLOSED only when the principal is fully repaid AND all interest
 * up to the payoff day is paid or waived. Otherwise ACTIVE.
 */
export function settledState(
  loan: LoanRow,
  txs: TransactionRow[],
  today: Temporal.PlainDate
): { status: 'ACTIVE' | 'CLOSED'; closed_date: string; interest_owed: number } {
  const live = liveTransactions(txs).sort((a, b) => (a.tx_date === b.tx_date ? a.id - b.id : a.tx_date.localeCompare(b.tx_date)));
  const { lent, owed } = principalFromTransactions(live);
  const charged = round2(openCycles(loan, live, today).reduce((s, c) => s + c.interest_amount, 0));
  const interestOwed = round2(charged - sumInterestCredit(live));
  if (lent > 0 && owed <= 0.009 && interestOwed <= 0.009) {
    return { status: 'CLOSED', closed_date: live[live.length - 1].tx_date, interest_owed: interestOwed };
  }
  return { status: 'ACTIVE', closed_date: '', interest_owed: interestOwed };
}

/**
 * Most interest a new receipt on `date` may carry: unpaid interest of every month that has started by
 * that date (the running month in full), or, if the receipt clears the principal, interest by days up
 * to that date. Excess interest is refused, never carried forward silently.
 */
export function interestPayableOn(
  loan: LoanRow,
  txs: TransactionRow[],
  date: string,
  principalPart: number,
  today: Temporal.PlainDate
): number {
  const candidate: TransactionRow = {
    id: Number.MAX_SAFE_INTEGER, receipt_no: '', loan_id: loan.id, client_id: loan.client_id, tx_type: 'REPAYMENT',
    tx_date: date, total_amount: principalPart, interest_component: 0, principal_component: principalPart,
    payment_mode: '', reference_no: '', balance_principal_after: 0, notes: '',
  };
  const cycles = openCycles(loan, [...liveTransactions(txs), candidate], today);
  const charged = cycles.filter((c) => c.period_start <= date).reduce((s, c) => s + c.interest_amount, 0);
  return round2(Math.max(0, charged - sumInterestCredit(txs)));
}

export interface SettlementQuote {
  loan_id: number;
  loan_code: string;
  date: string;
  principal: number;
  /** Months already due and not fully paid, plus the part month up to the settlement date. */
  months: Array<{
    cycle_no: number;
    period_start: string;
    due_date: string;
    principal_basis: number;
    rate: number;
    period_days: number;
    month_days: number;
    pro_rata: boolean;
    interest_amount: number;
    paid_amount: number;
    unpaid_amount: number;
  }>;
  interest_charged: number;
  interest_paid: number;
  interest_due: number;
  /** Interest already received beyond the interest up to this date (not refunded automatically). */
  interest_excess: number;
  total: number;
}

/** What it takes to close the loan on `date`: all principal + interest up to that day (part month by days). */
export function settlementQuote(
  loan: LoanRow,
  txs: TransactionRow[],
  date: string,
  today: Temporal.PlainDate
): SettlementQuote {
  const { owed } = principalFromTransactions(txs);
  const candidate: TransactionRow = {
    id: Number.MAX_SAFE_INTEGER, receipt_no: '', loan_id: loan.id, client_id: loan.client_id, tx_type: 'REPAYMENT',
    tx_date: date, total_amount: owed, interest_component: 0, principal_component: owed,
    payment_mode: '', reference_no: '', balance_principal_after: 0, notes: '',
  };
  const cycles = openCycles(loan, owed > 0 ? [...liveTransactions(txs), candidate] : liveTransactions(txs), today);
  const charged = round2(cycles.reduce((s, c) => s + c.interest_amount, 0));
  const paid = sumInterestCredit(txs);
  const due = round2(Math.max(0, charged - paid));
  const rate = Number(loan.monthly_interest_rate);
  return {
    loan_id: loan.id,
    loan_code: loan.loan_code,
    date,
    principal: owed,
    months: cycles
      .filter((c) => c.unpaid_amount > 0.009 || c.pro_rata)
      .map((c) => ({
        cycle_no: c.cycle_no, period_start: c.period_start, due_date: c.due_date, principal_basis: c.principal_basis, rate,
        period_days: c.period_days, month_days: c.month_days, pro_rata: c.pro_rata,
        interest_amount: c.interest_amount, paid_amount: c.paid_amount, unpaid_amount: c.unpaid_amount,
      })),
    interest_charged: charged,
    interest_paid: paid,
    interest_due: due,
    interest_excess: round2(Math.max(0, paid - charged)),
    total: round2(owed + due),
  };
}

export function buildLedgerForLoans(
  loans: ComputedLoan[],
  txs: TransactionRow[],
  today: Temporal.PlainDate
): LedgerEntry[] {
  const rawEvents: Array<{
    sortDate: string;
    sortOrder: number; // 1 = disbursement/topup, 2 = accrual, 3 = repayment/waiver
    seq: number;
    entry: Omit<LedgerEntry, 'running_principal' | 'running_interest' | 'running_total'>;
  }> = [];

  let seq = 0;
  const loanMap = new Map<number, ComputedLoan>();
  for (const l of loans) {
    loanMap.set(l.id, l);
    // Add matured interest accruals (due_date <= today)
    for (const c of l.cycles) {
      if (Temporal.PlainDate.compare(Temporal.PlainDate.from(c.due_date), today) <= 0 && c.interest_amount > 0) {
        seq += 1;
        rawEvents.push({
          sortDate: c.due_date,
          sortOrder: 2,
          seq,
          entry: {
            id: `ACC-${l.id}-${c.cycle_no}`,
            date: c.due_date,
            loan_id: l.id,
            loan_code: l.loan_code,
            entry_type: 'INTEREST_ACCRUAL',
            particulars: c.pro_rata
              ? `Month #${c.cycle_no} Interest Accrued (${l.monthly_interest_rate}%/mo on ${c.principal_basis.toLocaleString('en-IN')} × ${c.period_days}/${c.month_days} days)`
              : `Month #${c.cycle_no} Interest Accrued (${l.monthly_interest_rate}%/mo on ${c.principal_basis.toLocaleString('en-IN')})`,
            receipt_no: '—',
            payment_mode: 'ACCRUAL',
            debit: c.interest_amount,
            credit: 0,
            interest_part: c.interest_amount,
            principal_part: 0,
          },
        });
      }
    }
  }

  for (const tx of txs) {
    const loan = loanMap.get(tx.loan_id);
    if (!loan) continue;
    seq += 1;
    const total = round2(Number(tx.total_amount));
    const intPart = round2(Number(tx.interest_component));
    const prinPart = round2(Number(tx.principal_component));

    if (tx.reversed_at) {
      // Kept on the statement for the record; it no longer changes any balance.
      rawEvents.push({
        sortDate: tx.tx_date,
        sortOrder: 3,
        seq: tx.id,
        entry: {
          id: `TX-${tx.id}`,
          tx_id: tx.id,
          date: tx.tx_date,
          loan_id: tx.loan_id,
          loan_code: loan.loan_code,
          entry_type: tx.tx_type,
          particulars: `REVERSED ${tx.receipt_no} (${total.toLocaleString('en-IN')}) on ${String(tx.reversed_at).slice(0, 10)}${tx.reversal_reason ? ` — ${tx.reversal_reason}` : ''}`,
          receipt_no: tx.receipt_no,
          payment_mode: tx.payment_mode,
          debit: 0,
          credit: 0,
          interest_part: 0,
          principal_part: 0,
          reversed: true,
        },
      });
      continue;
    }

    if (tx.tx_type === 'DISBURSEMENT' || tx.tx_type === 'TOP_UP') {
      rawEvents.push({
        sortDate: tx.tx_date,
        sortOrder: 1,
        seq: tx.id,
        entry: {
          id: `TX-${tx.id}`,
          tx_id: tx.id,
          date: tx.tx_date,
          loan_id: tx.loan_id,
          loan_code: loan.loan_code,
          entry_type: tx.tx_type,
          particulars:
            tx.tx_type === 'DISBURSEMENT'
              ? `Loan Disbursed (${loan.monthly_interest_rate}%/mo ${loan.interest_type === 'REDUCING' ? 'Reducing' : 'Fixed'})${tx.notes ? ` — ${tx.notes}` : ''}`
              : `Principal Top-Up Disbursed${tx.notes ? ` — ${tx.notes}` : ''}`,
          receipt_no: tx.receipt_no,
          payment_mode: tx.payment_mode,
          debit: total,
          credit: 0,
          interest_part: 0,
          principal_part: prinPart,
        },
      });
    } else {
      const parts: string[] = [];
      if (intPart > 0) parts.push(`Interest: ${intPart.toLocaleString('en-IN')}`);
      if (prinPart > 0) parts.push(`Principal: ${prinPart.toLocaleString('en-IN')}`);
      const labelPrefix = tx.tx_type === 'WAIVER' ? 'Waiver / Adjustment' : 'Payment Received';
      rawEvents.push({
        sortDate: tx.tx_date,
        sortOrder: 3,
        seq: tx.id,
        entry: {
          id: `TX-${tx.id}`,
          tx_id: tx.id,
          date: tx.tx_date,
          loan_id: tx.loan_id,
          loan_code: loan.loan_code,
          entry_type: tx.tx_type,
          particulars: `${labelPrefix} (${parts.join(' + ')})${tx.notes ? ` — ${tx.notes}` : ''}`,
          receipt_no: tx.receipt_no,
          payment_mode: tx.payment_mode,
          debit: 0,
          credit: total,
          interest_part: intPart,
          principal_part: prinPart,
        },
      });
    }
  }

  rawEvents.sort((a, b) => {
    if (a.sortDate !== b.sortDate) return a.sortDate.localeCompare(b.sortDate);
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.seq - b.seq;
  });

  let runPrin = 0;
  let runInt = 0;
  const ledger: LedgerEntry[] = [];

  for (const ev of rawEvents) {
    const e = ev.entry;
    if (e.entry_type === 'DISBURSEMENT' || e.entry_type === 'TOP_UP') {
      runPrin = round2(runPrin + e.principal_part);
    } else if (e.entry_type === 'INTEREST_ACCRUAL') {
      runInt = round2(runInt + e.interest_part);
    } else {
      runInt = round2(runInt - e.interest_part);
      runPrin = round2(Math.max(0, runPrin - e.principal_part));
    }
    ledger.push({
      ...e,
      running_principal: runPrin,
      running_interest: runInt,
      running_total: round2(runPrin + Math.max(0, runInt)),
    });
  }

  return ledger;
}

export function buildReminders(
  loans: ComputedLoan[],
  logsMap: Map<string, { status: string; snoozed_until: string }>,
  today: Temporal.PlainDate,
  upcomingDays: number,
  currencySymbol: string
): ReminderItem[] {
  const items: ReminderItem[] = [];
  const todayStr = today.toString();

  for (const loan of loans) {
    if (loan.status !== 'ACTIVE') continue;

    for (const c of loan.cycles) {
      if (c.status === 'PAID') continue;

      if (c.status === 'OVERDUE') {
        const key = `${loan.loan_code}:C${c.cycle_no}:OVERDUE`;
        const log = logsMap.get(key);
        const isSnoozedActive =
          log?.status === 'SNOOZED' && log.snoozed_until && log.snoozed_until > todayStr;
        const effectiveStatus = isSnoozedActive
          ? 'SNOOZED'
          : ((log?.status === 'SNOOZED' ? 'UNREAD' : log?.status || 'UNREAD') as ReminderItem['log_status']);

        items.push({
          reminder_key: key,
          category: 'OVERDUE',
          severity: 'critical',
          loan_id: loan.id,
          loan_code: loan.loan_code,
          client_id: loan.client_id,
          client_name: loan.client_name || 'Client',
          client_phone: loan.client_phone || '',
          due_date: c.due_date,
          amount_due: c.unpaid_amount,
          principal_outstanding: loan.principal_outstanding,
          days_overdue: c.days_delta,
          days_until_due: 0,
          title: `Overdue Interest (${c.days_delta}d late) — ${loan.client_name}`,
          message: `Month #${c.cycle_no} interest of ${currencySymbol}${c.unpaid_amount.toLocaleString('en-IN')} on ${loan.loan_code} was due on ${c.due_date}.`,
          log_status: effectiveStatus,
          snoozed_until: log?.snoozed_until || '',
        });
      } else if (c.status === 'DUE_TODAY') {
        const key = `${loan.loan_code}:C${c.cycle_no}:DUE_TODAY`;
        const log = logsMap.get(key);
        items.push({
          reminder_key: key,
          category: 'DUE_TODAY',
          severity: 'warning',
          loan_id: loan.id,
          loan_code: loan.loan_code,
          client_id: loan.client_id,
          client_name: loan.client_name || 'Client',
          client_phone: loan.client_phone || '',
          due_date: c.due_date,
          amount_due: c.unpaid_amount,
          principal_outstanding: loan.principal_outstanding,
          days_overdue: 0,
          days_until_due: 0,
          title: `Interest Due Today — ${loan.client_name}`,
          message: `Monthly interest of ${currencySymbol}${c.unpaid_amount.toLocaleString('en-IN')} for ${loan.loan_code} is due today (${c.due_date}).`,
          log_status: (log?.status as ReminderItem['log_status']) || 'UNREAD',
          snoozed_until: log?.snoozed_until || '',
        });
      } else if (c.status === 'UPCOMING') {
        const daysUntil = Math.abs(c.days_delta);
        if (daysUntil <= upcomingDays) {
          const key = `${loan.loan_code}:C${c.cycle_no}:UPCOMING`;
          const log = logsMap.get(key);
          items.push({
            reminder_key: key,
            category: 'UPCOMING',
            severity: 'info',
            loan_id: loan.id,
            loan_code: loan.loan_code,
            client_id: loan.client_id,
            client_name: loan.client_name || 'Client',
            client_phone: loan.client_phone || '',
            due_date: c.due_date,
            amount_due: c.unpaid_amount,
            principal_outstanding: loan.principal_outstanding,
            days_overdue: 0,
            days_until_due: daysUntil,
            title: `Upcoming Interest in ${daysUntil}d — ${loan.client_name}`,
            message: `${currencySymbol}${c.unpaid_amount.toLocaleString('en-IN')} interest for ${loan.loan_code} falls due on ${c.due_date}.`,
            log_status: (log?.status as ReminderItem['log_status']) || 'UNREAD',
            snoozed_until: log?.snoozed_until || '',
          });
        }
      }
    }

    // Check target maturity date reminder if principal still outstanding
    if (loan.maturity_date && /^\d{4}-\d{2}-\d{2}$/.test(loan.maturity_date) && loan.principal_outstanding > 0) {
      const matDate = Temporal.PlainDate.from(loan.maturity_date);
      const cmp = Temporal.PlainDate.compare(matDate, today);
      if (cmp <= 0) {
        const daysLate = today.since(matDate, { largestUnit: 'days' }).days;
        const key = `${loan.loan_code}:MATURITY:PAST`;
        const log = logsMap.get(key);
        items.push({
          reminder_key: key,
          category: 'MATURITY',
          severity: 'critical',
          loan_id: loan.id,
          loan_code: loan.loan_code,
          client_id: loan.client_id,
          client_name: loan.client_name || 'Client',
          client_phone: loan.client_phone || '',
          due_date: loan.maturity_date,
          amount_due: loan.total_outstanding,
          principal_outstanding: loan.principal_outstanding,
          days_overdue: daysLate,
          days_until_due: 0,
          title:
            daysLate === 0
              ? `Principal Maturity Today — ${loan.client_name}`
              : `Past Maturity (${daysLate}d) — ${loan.client_name}`,
          message: `Principal of ${currencySymbol}${loan.principal_outstanding.toLocaleString('en-IN')} on ${loan.loan_code} reached target maturity on ${loan.maturity_date}.`,
          log_status: (log?.status as ReminderItem['log_status']) || 'UNREAD',
          snoozed_until: log?.snoozed_until || '',
        });
      } else {
        const daysLeft = matDate.since(today, { largestUnit: 'days' }).days;
        if (daysLeft <= 14) {
          const key = `${loan.loan_code}:MATURITY:SOON`;
          const log = logsMap.get(key);
          items.push({
            reminder_key: key,
            category: 'MATURITY',
            severity: 'info',
            loan_id: loan.id,
            loan_code: loan.loan_code,
            client_id: loan.client_id,
            client_name: loan.client_name || 'Client',
            client_phone: loan.client_phone || '',
            due_date: loan.maturity_date,
            amount_due: loan.total_outstanding,
            principal_outstanding: loan.principal_outstanding,
            days_overdue: 0,
            days_until_due: daysLeft,
            title: `Loan Maturing in ${daysLeft}d — ${loan.client_name}`,
            message: `${loan.loan_code} principal (${currencySymbol}${loan.principal_outstanding.toLocaleString('en-IN')}) matures on ${loan.maturity_date}.`,
            log_status: (log?.status as ReminderItem['log_status']) || 'UNREAD',
            snoozed_until: log?.snoozed_until || '',
          });
        }
      }
    }
  }

  const priorityRank: Record<ReminderItem['category'], number> = {
    OVERDUE: 1,
    DUE_TODAY: 2,
    MATURITY: 3,
    UPCOMING: 4,
  };

  items.sort((a, b) => {
    if (priorityRank[a.category] !== priorityRank[b.category]) {
      return priorityRank[a.category] - priorityRank[b.category];
    }
    return a.due_date.localeCompare(b.due_date);
  });

  return items;
}
