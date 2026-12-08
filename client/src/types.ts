export type LoanCategory = 'SECURED' | 'UNSECURED';
export type SecurityAssetType =
  | 'NONE'
  | 'PROPERTY_MORTGAGE'
  | 'GOLD_JEWELLERY'
  | 'VEHICLE'
  | 'FD_SHARES'
  | 'OTHER_COLLATERAL';

// ---- Loan edit (corrections with preview + audit history) ----

export type LoanEditField =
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

export type LoanEditChanges = Partial<Record<LoanEditField, string | number>>;

export interface LoanEditSnapshot {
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

export interface LoanEditPreview {
  loan_id: number;
  loan_code: string;
  changes: Array<{ field: LoanEditField; label: string; financial: boolean; old_value: string; new_value: string }>;
  financial: boolean;
  before: LoanEditSnapshot;
  after: LoanEditSnapshot;
  warnings: string[];
  unchanged_records: { payments: number; top_ups: number };
}

export interface LoanChangeLogItem {
  id: number;
  changed_at: string;
  changed_by: string;
  field: LoanEditField;
  label: string;
  old_value: string;
  new_value: string;
  reason: string;
}

export interface MortgagedPropertyItem {
  property_identifier: string;
  asset_type: string;
  collateral_value: number;
  mortgaged_principal: number;
  loans_count: number;
  collateral_note: string;
}

export interface PortfolioKPIs {
  active_loans_count: number;
  closed_loans_count: number;
  active_clients_count: number;
  total_clients_count: number;
  total_principal_disbursed_all_time: number;
  total_principal_outstanding: number;
  secured_principal_outstanding: number;
  unsecured_principal_outstanding: number;
  secured_loans_count: number;
  unsecured_loans_count: number;
  total_collateral_value: number;
  total_unpaid_interest: number;
  total_receivable: number;
  total_interest_earned: number;
  monthly_expected_interest_run_rate: number;
  overdue_count: number;
  due_today_count: number;
  upcoming_count: number;
  unread_reminders_count: number;
  overdue_loans_count: number;
  due_today_loans_count: number;
  total_collected: number;
  total_principal_repaid: number;
  total_waived: number;
}

export interface ClientSummary {
  id: number;
  code: string;
  full_name: string;
  phone: string;
  email: string;
  address: string;
  pan_number: string;
  /** True when a profile photo is stored; photo_version changes with every new photo. */
  has_photo?: boolean;
  photo_version?: string | null;
  id_proof_ref: string;
  notes: string;
  created_at: string;
  active_loans_count: number;
  total_loans_count: number;
  principal_borrowed: number;
  principal_outstanding: number;
  secured_principal_outstanding: number;
  unsecured_principal_outstanding: number;
  unpaid_interest: number;
  total_outstanding: number;
  total_interest_paid: number;
  next_due_date: string | null;
  has_overdue: boolean;
}

export interface InterestCycle {
  cycle_no: number;
  period_start: string;
  due_date: string;
  principal_basis: number;
  interest_amount: number;
  /** Days in this period and in the full month it is measured against; pro_rata = charged by days. */
  period_days?: number;
  month_days?: number;
  pro_rata?: boolean;
  /** Principal owed at the period start / due date, and principal repaid or topped up within the period. */
  opening_principal?: number;
  principal_repaid?: number;
  top_up?: number;
  closing_principal?: number;
  paid_amount: number;
  unpaid_amount: number;
  status: 'PAID' | 'OVERDUE' | 'DUE_TODAY' | 'UPCOMING';
  days_delta: number;
}

export interface LoanDocumentItem {
  id: number;
  loan_id: number;
  client_id: number;
  doc_category: string;
  title: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  notes: string;
  created_at: string;
}

export interface ComputedLoan {
  id: number;
  loan_code: string;
  client_id: number;
  client_name?: string;
  client_phone?: string;
  client_code?: string;
  loan_category: LoanCategory;
  asset_type: string;
  property_identifier: string;
  collateral_value: number;
  current_ltv_pct: number;
  principal_disbursed: number;
  principal_outstanding: number;
  monthly_interest_rate: number;
  annual_interest_rate: number;
  interest_type: 'REDUCING' | 'FIXED';
  disbursement_date: string;
  due_day: number;
  maturity_date: string;
  collateral_note: string;
  status: 'ACTIVE' | 'CLOSED';
  closed_date: string;
  notes: string;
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
  documents_count?: number;
  documents?: LoanDocumentItem[];
}

export interface TransactionItem {
  id: number;
  receipt_no: string;
  loan_id: number;
  loan_code?: string;
  client_id: number;
  client_name?: string;
  client_phone?: string;
  tx_type: 'DISBURSEMENT' | 'REPAYMENT' | 'TOP_UP' | 'WAIVER';
  tx_date: string;
  total_amount: number;
  interest_component: number;
  principal_component: number;
  payment_mode: string;
  reference_no: string;
  balance_principal_after: number;
  notes: string;
  created_at?: string;
  /** Reversed receipts stay on record ('' = not reversed). */
  reversed_at?: string;
  reversed_by?: string;
  reversal_reason?: string;
}

/** Settlement quote from the server: everything needed to close a loan on a date. */
export interface SettlementQuote {
  loan_id: number;
  loan_code: string;
  date: string;
  principal: number;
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
  interest_excess: number;
  total: number;
}

export interface ReversalFigures {
  status: 'ACTIVE' | 'CLOSED';
  principal_outstanding: number;
  accrued_interest_unpaid: number;
  total_outstanding: number;
  total_interest_paid: number;
  next_due_date: string | null;
  next_due_amount: number;
}

export interface ReversalPreview {
  receipt_no: string;
  tx_type: string;
  tx_date: string;
  total_amount: number;
  interest_component: number;
  principal_component: number;
  loan_code: string;
  before: ReversalFigures;
  after: ReversalFigures;
  reopens_loan: boolean;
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

export interface LedgerEntry {
  id: string;
  date: string;
  loan_id: number;
  loan_code: string;
  entry_type: 'DISBURSEMENT' | 'TOP_UP' | 'INTEREST_ACCRUAL' | 'REPAYMENT' | 'WAIVER';
  particulars: string;
  receipt_no: string;
  payment_mode: string;
  debit: number;
  credit: number;
  interest_part: number;
  principal_part: number;
  running_principal: number;
  running_interest: number;
  running_total: number;
  tx_id?: number;
  reversed?: boolean;
}

export interface BootstrapData {
  today: string;
  settings: Record<string, string>;
  lan_urls: Array<{ ip: string; dev_web_url: string; api_url: string }>;
  portfolio_kpis: PortfolioKPIs;
  clients: ClientSummary[];
  loans: ComputedLoan[];
  transactions: TransactionItem[];
  reminders: ReminderItem[];
  mortgaged_properties: MortgagedPropertyItem[];
}
