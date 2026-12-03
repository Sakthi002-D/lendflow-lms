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
}

export interface InterestCycle {
  cycle_no: number;
  period_start: string;
  due_date: string;
  principal_basis: number;
  interest_amount: number;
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
    | 'loan_category'
  > {
  loan_category: 'SECURED' | 'UNSECURED';
  asset_type: string;
  property_identifier: string;
  collateral_value: number;
  ltv_limit_percent: number;
  current_ltv_pct: number;
  cibil_score_at_disbursement: number;
  policy_override: boolean;
  override_reason: string;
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

function computeCycleDueDate(
  startDate: Temporal.PlainDate,
  dueDay: number,
  cycleNo: number
): Temporal.PlainDate {
  const shifted = startDate.add({ months: cycleNo }, { overflow: 'constrain' });
  if (!dueDay || dueDay === startDate.day) {
    return shifted;
  }
  const adjusted = shifted.with({ day: Math.min(Math.max(dueDay, 1), 31) }, { overflow: 'constrain' });
  if (cycleNo === 1 && Temporal.PlainDate.compare(adjusted, startDate) <= 0) {
    return adjusted.add({ months: 1 }, { overflow: 'constrain' });
  }
  return adjusted;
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
  const sortedTxs = [...loanTxs].sort((a, b) =>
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
  }> = [];

  // Generate monthly billing cycles from disbursement up to stopDate (+ 1 upcoming cycle if ACTIVE)
  let k = 1;
  let prevBoundary = startDate;
  const maxCyclesGuard = 240; // 20 years safety cap

  while (k <= maxCyclesGuard) {
    const dueDate = computeCycleDueDate(startDate, loan.due_day, k);
    const periodStartIso = prevBoundary.toString();

    if (loan.status === 'CLOSED') {
      if (Temporal.PlainDate.compare(dueDate, stopDate) > 0) {
        break;
      }
    } else {
      // For ACTIVE loans: include all cycles with due_date <= today, plus the single current cycle whose period_start <= today < due_date
      if (Temporal.PlainDate.compare(prevBoundary, today) > 0) {
        break;
      }
    }

    const { reducingPrincipal, fixedPrincipal } = getPrincipalAtDate(loan, sortedTxs, periodStartIso);
    const basis = loan.interest_type === 'FIXED' ? fixedPrincipal : reducingPrincipal;
    const interestAmt = basis > 0 ? round2(basis * (monthlyRate / 100)) : 0;

    if (interestAmt > 0 || loan.status === 'ACTIVE') {
      rawCycles.push({
        cycle_no: k,
        period_start: periodStartIso,
        due_date: dueDate,
        principal_basis: basis,
        interest_amount: interestAmt,
      });
    }

    // If this cycle's due_date is already in the future (> today), we have captured the next upcoming cycle; stop
    if (loan.status === 'ACTIVE' && Temporal.PlainDate.compare(dueDate, today) > 0) {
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
  const resolvedLtvLimit = round2(Number(loan.ltv_limit_percent || 60));
  const currentLtvPct =
    resolvedCategory === 'SECURED' && resolvedCollateralVal > 0
      ? round2((principalOutstanding / resolvedCollateralVal) * 100)
      : 0;

  return {
    ...loan,
    loan_category: resolvedCategory,
    asset_type: loan.asset_type || (resolvedCategory === 'SECURED' ? 'PROPERTY_MORTGAGE' : 'NONE'),
    property_identifier: loan.property_identifier || '',
    collateral_value: resolvedCollateralVal,
    ltv_limit_percent: resolvedLtvLimit,
    current_ltv_pct: currentLtvPct,
    cibil_score_at_disbursement: Number(loan.cibil_score_at_disbursement || 0),
    policy_override: Boolean(loan.policy_override),
    override_reason: loan.override_reason || '',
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
            particulars: `Month #${c.cycle_no} Interest Accrued (${l.monthly_interest_rate}%/mo on ${c.principal_basis.toLocaleString('en-IN')})`,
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
