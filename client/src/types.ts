export type LoanCategory = 'SECURED' | 'UNSECURED';
export type SecurityAssetType =
  | 'NONE'
  | 'PROPERTY_MORTGAGE'
  | 'GOLD_JEWELLERY'
  | 'VEHICLE'
  | 'FD_SHARES'
  | 'OTHER_COLLATERAL';

export type CibilBand = 'EXCELLENT' | 'GOOD' | 'FAIR' | 'POOR' | 'HIGH_RISK' | 'UNCHECKED';

export interface CibilTradelineItem {
  account_no: string;
  lender_name: string;
  loan_type: string;
  category: 'SECURED' | 'UNSECURED';
  status: 'ACTIVE' | 'CLOSED' | 'OVERDUE' | 'WRITTEN_OFF';
  sanctioned_amount: number;
  current_balance: number;
  overdue_amount: number;
  opened_date: string;
  closed_date: string | null;
  late_payment_count: number;
  max_dpd: '0 DPD' | '30 DPD' | '60 DPD' | '90+ DPD';
}

export interface CibilEnquiryItem {
  enquiry_date: string;
  institution: string;
  loan_purpose: string;
  enquiry_amount: number;
}

export interface CibilReport {
  pan_number: string;
  entity_type: string;
  applicant_name: string;
  score: number;
  score_band: Exclude<CibilBand, 'UNCHECKED'>;
  ecn_control_number: string;
  total_loans_count: number;
  active_accounts: number;
  closed_accounts: number;
  overdue_accounts: number;
  written_off_settled_count: number;
  secured_accounts_count: number;
  unsecured_accounts_count: number;
  total_sanctioned_amount: number;
  total_current_balance: number;
  total_overdue_amount: number;
  credit_utilization_pct: number;
  total_late_payments_count: number;
  dpd_30_plus_last_12m: number;
  dpd_60_plus_count: number;
  dpd_90_plus_npa_count: number;
  on_time_payment_pct: number;
  total_enquiries_count: number;
  enquiries_last_3m: number;
  enquiries_last_6m: number;
  enquiries_last_12m: number;
  oldest_tradeline_years: number;
  loan_accounts: CibilTradelineItem[];
  enquiry_history: CibilEnquiryItem[];
  source: 'BUREAU_API_SANDBOX' | 'LIVE_BUREAU_API' | 'MANUAL_VERIFIED';
  checked_at: string;
}

export interface CibilCheckLog {
  id: number;
  pan_number: string;
  applicant_name: string;
  client_id: number | null;
  score: number;
  score_band: CibilBand;
  source: string;
  checked_at: string;
  report: CibilReport | null;
}

export interface MortgagedPropertyItem {
  property_identifier: string;
  asset_type: string;
  collateral_value: number;
  mortgaged_principal: number;
  loans_count: number;
  collateral_note: string;
}

export interface UnderwritingCheckItem {
  id: string;
  label: string;
  status: 'PASS' | 'WARN' | 'FAIL';
  detail: string;
}

export interface EligibilityEvaluation {
  eligible: boolean;
  verdict: 'ELIGIBLE' | 'REDUCE_OR_COLLATERALIZE' | 'INELIGIBLE' | 'CIBIL_REQUIRED';
  pan_number: string;
  cibil_score: number;
  cibil_band: CibilBand;
  loan_category: LoanCategory;
  asset_type: SecurityAssetType;
  collateral_value: number;
  property_identifier: string;
  requested_amount: number;
  max_policy_limit: number;
  existing_exposure_deducted: number;
  net_available_limit: number;
  max_allowed_ltv_pct: number;
  proposed_ltv_pct: number;
  recommended_monthly_rate: number;
  summary_message: string;
  checks: UnderwritingCheckItem[];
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
}

export interface ClientSummary {
  id: number;
  code: string;
  full_name: string;
  phone: string;
  email: string;
  address: string;
  pan_number: string;
  cibil_score: number;
  cibil_band: CibilBand;
  cibil_checked_at?: string;
  cibil_report?: CibilReport | null;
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
  ltv_limit_percent: number;
  current_ltv_pct: number;
  cibil_score_at_disbursement: number;
  policy_override: boolean;
  override_reason: string;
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
  recent_cibil_checks: CibilCheckLog[];
  mortgaged_properties: MortgagedPropertyItem[];
}
