import { round2 } from './engine.js';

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
  // Loan counts & breakdown
  total_loans_count: number;
  active_accounts: number;
  closed_accounts: number;
  overdue_accounts: number;
  written_off_settled_count: number;
  secured_accounts_count: number;
  unsecured_accounts_count: number;
  // Loan amounts
  total_sanctioned_amount: number;
  total_current_balance: number;
  total_overdue_amount: number;
  credit_utilization_pct: number;
  // Late payments & DPD history
  total_late_payments_count: number;
  dpd_30_plus_last_12m: number;
  dpd_60_plus_count: number;
  dpd_90_plus_npa_count: number;
  on_time_payment_pct: number;
  // Credit enquiries
  total_enquiries_count: number;
  enquiries_last_3m: number;
  enquiries_last_6m: number;
  enquiries_last_12m: number;
  oldest_tradeline_years: number;
  // Itemized bureau tradelines & credit enquiries
  loan_accounts: CibilTradelineItem[];
  enquiry_history: CibilEnquiryItem[];
  source: 'BUREAU_API_SANDBOX' | 'LIVE_BUREAU_API' | 'MANUAL_VERIFIED';
  checked_at: string;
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

const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;

const ENTITY_MAP: Record<string, string> = {
  P: 'Individual / Personal',
  C: 'Company / Corporate',
  F: 'Partnership Firm / LLP',
  H: 'Hindu Undivided Family (HUF)',
  T: 'Trust',
  A: 'Association of Persons',
};

export function normalizePan(raw: string): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/\s+/g, '')
    .trim();
}

export function validatePan(raw: string): { valid: boolean; normalized: string; entityType: string; error?: string } {
  const normalized = normalizePan(raw);
  if (!normalized) {
    return { valid: false, normalized: '', entityType: '', error: 'PAN number is required.' };
  }
  if (!PAN_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      entityType: '',
      error: 'Invalid PAN format. Expected 10 characters like ABCPS4412K (5 letters, 4 digits, 1 letter).',
    };
  }
  const fourth = normalized[3];
  return {
    valid: true,
    normalized,
    entityType: ENTITY_MAP[fourth] || 'Registered Entity',
  };
}

export function getCibilBand(score: number): CibilBand {
  if (!score || score < 300) return 'UNCHECKED';
  if (score >= 750) return 'EXCELLENT';
  if (score >= 700) return 'GOOD';
  if (score >= 650) return 'FAIR';
  if (score >= 550) return 'POOR';
  return 'HIGH_RISK';
}

const PRESET_PAN_SCORES: Record<string, number> = {
  ABCPS4412K: 792, // Karthik
  BNMPS9981M: 745, // Meenakshi
  CRLPR4821E: 638, // Aravind
  DKLPP3029F: 815, // Priya
  GHJPS1190R: 712, // Senthil
};

function deterministicHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

const SAMPLE_LENDERS = [
  'HDFC Bank',
  'State Bank of India',
  'ICICI Bank',
  'Bajaj Finance',
  'Muthoot Finance',
  'Axis Bank',
  'Cholamandalam Fin',
  'Kotak Mahindra Bank',
  'Sundaram Finance',
  'Shriram Finance',
];

const SAMPLE_TRADELINE_TEMPLATES: Array<{
  loan_type: string;
  category: 'SECURED' | 'UNSECURED';
  code: string;
  baseAmount: number;
}> = [
  { loan_type: 'Loan Against Property (LAP)', category: 'SECURED', code: 'LAP', baseAmount: 1200000 },
  { loan_type: 'Gold Jewellery Loan', category: 'SECURED', code: 'GLD', baseAmount: 350000 },
  { loan_type: 'Personal Unsecured Loan', category: 'UNSECURED', code: 'PLN', baseAmount: 250000 },
  { loan_type: 'Business Working Capital', category: 'UNSECURED', code: 'BIZ', baseAmount: 450000 },
  { loan_type: 'Commercial / Auto Loan', category: 'SECURED', code: 'VEH', baseAmount: 600000 },
  { loan_type: 'Consumer Durable / Credit Line', category: 'UNSECURED', code: 'CDL', baseAmount: 120000 },
  { loan_type: 'Housing / Mortgage Loan', category: 'SECURED', code: 'HML', baseAmount: 1800000 },
];

export function buildDetailedCibilReport(params: {
  pan: string;
  entityType: string;
  applicantName: string;
  score: number;
  source: 'BUREAU_API_SANDBOX' | 'LIVE_BUREAU_API' | 'MANUAL_VERIFIED';
  checkedAt: string;
  overrides?: Partial<CibilReport>;
}): CibilReport {
  const pan = normalizePan(params.pan || 'ABCPS4412K') || 'ABCPS4412K';
  const score = Math.min(900, Math.max(300, Math.round(params.score || 720)));
  const band = getCibilBand(score) as Exclude<CibilBand, 'UNCHECKED'>;
  const hash = deterministicHash(pan);
  const ov = params.overrides || {};

  const activeCount = ov.active_accounts ?? (2 + (hash % 4)); // 2..5 active loans
  const closedCount = ov.closed_accounts ?? (2 + ((hash >> 3) % 5)); // 2..6 closed loans
  const totalLoans = activeCount + closedCount;

  const overdueAccounts =
    ov.overdue_accounts ?? (score >= 715 ? 0 : score >= 645 ? (hash % 2 === 0 ? 1 : 0) : 1 + (hash % 2));
  const writtenOffCount = ov.written_off_settled_count ?? (score < 580 ? 1 : 0);

  const loanAccounts: CibilTradelineItem[] = [];
  let securedCount = 0;
  let unsecuredCount = 0;
  let totalSanctioned = 0;
  let totalCurrentBalance = 0;
  let totalOverdueAmount = 0;
  let sumLatePayments = 0;
  let dpd30Count = 0;
  let dpd60Count = 0;
  let dpd90Count = 0;

  for (let i = 0; i < totalLoans; i += 1) {
    const isClosed = i >= activeCount;
    const tpl = SAMPLE_TRADELINE_TEMPLATES[(hash + i * 3) % SAMPLE_TRADELINE_TEMPLATES.length];
    const lender = SAMPLE_LENDERS[(hash + i * 5) % SAMPLE_LENDERS.length];
    const factor = 0.65 + (((hash >> (i + 1)) % 9) * 0.15);
    const sanctioned = Math.round((tpl.baseAmount * factor) / 10000) * 10000;

    if (tpl.category === 'SECURED') securedCount += 1;
    else unsecuredCount += 1;

    const isThisOverdue = !isClosed && i < overdueAccounts;
    const isWrittenOff = !isClosed && writtenOffCount > 0 && i === 0 && score < 580;

    let currentBal = 0;
    if (!isClosed) {
      const paydownRatio = 0.32 + (((hash >> (i + 2)) % 5) * 0.12);
      currentBal = Math.round((sanctioned * paydownRatio) / 5000) * 5000;
    }

    let lateCount = 0;
    let maxDpd: CibilTradelineItem['max_dpd'] = '0 DPD';
    let overdueAmt = 0;

    if (score >= 760) {
      lateCount = i === totalLoans - 1 && hash % 4 === 0 ? 1 : 0;
      maxDpd = lateCount > 0 ? '30 DPD' : '0 DPD';
    } else if (score >= 700) {
      lateCount = i % 3 === 0 ? 1 : 0;
      maxDpd = lateCount > 0 ? '30 DPD' : '0 DPD';
    } else if (score >= 640) {
      lateCount = i === 0 ? 2 + (hash % 2) : i % 2 === 0 ? 1 : 0;
      maxDpd = i === 0 ? '60 DPD' : lateCount > 0 ? '30 DPD' : '0 DPD';
    } else {
      lateCount = i === 0 ? 4 + (hash % 4) : 1 + (i % 3);
      maxDpd = i === 0 ? '90+ DPD' : i === 1 ? '60 DPD' : '30 DPD';
    }

    if (isThisOverdue || isWrittenOff) {
      overdueAmt = Math.max(8500, Math.round((currentBal * 0.12) / 500) * 500);
      if (lateCount === 0) lateCount = 2;
      if (maxDpd === '0 DPD') maxDpd = score < 620 ? '90+ DPD' : '30 DPD';
    }

    sumLatePayments += lateCount;
    if (maxDpd === '30 DPD') dpd30Count += 1;
    if (maxDpd === '60 DPD') {
      dpd30Count += 1;
      dpd60Count += 1;
    }
    if (maxDpd === '90+ DPD') {
      dpd30Count += 2;
      dpd60Count += 1;
      dpd90Count += 1;
    }

    totalSanctioned += sanctioned;
    totalCurrentBalance += currentBal;
    totalOverdueAmount += overdueAmt;

    const openYear = 2019 + ((hash + i) % 6);
    const openMonth = String(1 + ((hash + i * 2) % 12)).padStart(2, '0');
    const openedDate = `${openYear}-${openMonth}-12`;
    const closedDate = isClosed
      ? `${Math.min(2026, openYear + 1 + (i % 3))}-${String(1 + ((hash + i * 4) % 12)).padStart(2, '0')}-24`
      : null;

    loanAccounts.push({
      account_no: `${tpl.code}-••${String(1000 + ((hash + i * 791) % 8999))}`,
      lender_name: lender,
      loan_type: tpl.loan_type,
      category: tpl.category,
      status: isWrittenOff ? 'WRITTEN_OFF' : isThisOverdue ? 'OVERDUE' : isClosed ? 'CLOSED' : 'ACTIVE',
      sanctioned_amount: sanctioned,
      current_balance: currentBal,
      overdue_amount: overdueAmt,
      opened_date: openedDate,
      closed_date: closedDate,
      late_payment_count: lateCount,
      max_dpd: maxDpd,
    });
  }

  const utilization =
    ov.credit_utilization_pct ??
    (score >= 760
      ? 14 + (hash % 18)
      : score >= 700
      ? 28 + (hash % 22)
      : score >= 650
      ? 48 + (hash % 22)
      : 72 + (hash % 24));

  const enq3m = ov.enquiries_last_3m ?? (score >= 750 ? hash % 2 : score >= 675 ? 1 + (hash % 2) : 2 + (hash % 4));
  const enq6m = ov.enquiries_last_6m ?? Math.max(enq3m, score >= 750 ? 1 + (hash % 2) : 2 + (hash % 5));
  const enq12m = ov.enquiries_last_12m ?? enq6m + 1 + (hash % 3);
  const totalEnquiries = ov.total_enquiries_count ?? enq12m + 2 + (hash % 5);

  const enquiryPurposes = [
    'Personal Unsecured Loan',
    'Loan Against Property',
    'Business Working Capital',
    'Gold Jewellery Loan',
    'Credit Card / Overdraft',
  ];

  const enquiryHistory: CibilEnquiryItem[] = [];
  const enquiryItemsCount = Math.min(8, Math.max(2, enq12m));
  for (let e = 0; e < enquiryItemsCount; e += 1) {
    const monthsAgo = e === 0 ? 0 : e * 2;
    const eqDate = new Date(Date.now() - monthsAgo * 28 * 86400 * 1000).toISOString().slice(0, 10);
    const inst = SAMPLE_LENDERS[(hash + e * 3 + 1) % SAMPLE_LENDERS.length];
    const purp = enquiryPurposes[(hash + e * 2) % enquiryPurposes.length];
    const amt = (1 + ((hash + e * 7) % 12)) * 50000;
    enquiryHistory.push({
      enquiry_date: eqDate,
      institution: inst,
      loan_purpose: purp,
      enquiry_amount: amt,
    });
  }

  const totalScheduledCheckpoints = Math.max(24, totalLoans * 18);
  const onTimePct = round2(
    Math.max(52, Math.min(100, ((totalScheduledCheckpoints - sumLatePayments) / totalScheduledCheckpoints) * 100))
  );

  const oldestYears = ov.oldest_tradeline_years ?? (2 + (hash % 11));

  return {
    pan_number: pan,
    entity_type: params.entityType || 'Individual / Personal',
    applicant_name: params.applicantName?.trim() || 'PAN Holder',
    score,
    score_band: band,
    ecn_control_number:
      ov.ecn_control_number ||
      `ECN-${params.checkedAt.slice(0, 10).replace(/-/g, '')}-${String((hash % 9000000) + 1000000)}`,
    total_loans_count: ov.total_loans_count ?? totalLoans,
    active_accounts: activeCount,
    closed_accounts: closedCount,
    overdue_accounts: overdueAccounts,
    written_off_settled_count: writtenOffCount,
    secured_accounts_count: ov.secured_accounts_count ?? securedCount,
    unsecured_accounts_count: ov.unsecured_accounts_count ?? unsecuredCount,
    total_sanctioned_amount: ov.total_sanctioned_amount ?? totalSanctioned,
    total_current_balance: ov.total_current_balance ?? totalCurrentBalance,
    total_overdue_amount: ov.total_overdue_amount ?? totalOverdueAmount,
    credit_utilization_pct: utilization,
    total_late_payments_count: ov.total_late_payments_count ?? sumLatePayments,
    dpd_30_plus_last_12m: ov.dpd_30_plus_last_12m ?? dpd30Count,
    dpd_60_plus_count: ov.dpd_60_plus_count ?? dpd60Count,
    dpd_90_plus_npa_count: ov.dpd_90_plus_npa_count ?? dpd90Count,
    on_time_payment_pct: ov.on_time_payment_pct ?? onTimePct,
    total_enquiries_count: totalEnquiries,
    enquiries_last_3m: enq3m,
    enquiries_last_6m: enq6m,
    enquiries_last_12m: enq12m,
    oldest_tradeline_years: oldestYears,
    loan_accounts: ov.loan_accounts && ov.loan_accounts.length > 0 ? ov.loan_accounts : loanAccounts,
    enquiry_history: ov.enquiry_history && ov.enquiry_history.length > 0 ? ov.enquiry_history : enquiryHistory,
    source: params.source,
    checked_at: params.checkedAt,
  };
}

export function enrichCibilReport(raw: Partial<CibilReport> | null | undefined): CibilReport | null {
  if (!raw || !raw.score || raw.score < 300) return null;
  if (
    typeof raw.total_loans_count === 'number' &&
    typeof raw.closed_accounts === 'number' &&
    typeof raw.total_sanctioned_amount === 'number' &&
    typeof raw.total_late_payments_count === 'number' &&
    Array.isArray(raw.loan_accounts) &&
    Array.isArray(raw.enquiry_history)
  ) {
    return raw as CibilReport;
  }
  const panCheck = validatePan(raw.pan_number || 'ABCPS4412K');
  return buildDetailedCibilReport({
    pan: panCheck.valid ? panCheck.normalized : 'ABCPS4412K',
    entityType: raw.entity_type || panCheck.entityType || 'Individual / Personal',
    applicantName: raw.applicant_name || 'PAN Holder',
    score: raw.score,
    source: raw.source || 'BUREAU_API_SANDBOX',
    checkedAt: raw.checked_at || new Date().toISOString(),
    overrides: raw,
  });
}

export async function checkCibilByPan(params: {
  pan: string;
  applicantName?: string;
  phone?: string;
  manualOverrideScore?: number;
  settings: Record<string, string>;
}): Promise<CibilReport> {
  const check = validatePan(params.pan);
  if (!check.valid) {
    throw new Error(check.error || 'Invalid PAN');
  }
  const pan = check.normalized;
  const nowIso = new Date().toISOString();
  const hash = deterministicHash(pan);

  // 1. Optional Manual Verified Override (if lender enters score from official borrower PDF)
  if (
    typeof params.manualOverrideScore === 'number' &&
    params.manualOverrideScore >= 300 &&
    params.manualOverrideScore <= 900
  ) {
    const sc = Math.round(params.manualOverrideScore);
    return buildDetailedCibilReport({
      pan,
      entityType: check.entityType,
      applicantName: params.applicantName?.trim() || 'Verified Applicant',
      score: sc,
      source: 'MANUAL_VERIFIED',
      checkedAt: nowIso,
      overrides: {
        ecn_control_number: `MAN-${nowIso.slice(0, 10).replace(/-/g, '')}-${String((hash % 900000) + 100000)}`,
      },
    });
  }

  // 2. Optional Live Bureau Webhook Integration if configured in Settings
  const liveUrl = (params.settings.cibil_live_api_url || '').trim();
  if (liveUrl) {
    const resp = await fetch(liveUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(params.settings.cibil_live_api_key
          ? { Authorization: `Bearer ${params.settings.cibil_live_api_key}` }
          : {}),
      },
      body: JSON.stringify({
        pan,
        name: params.applicantName || '',
        mobile: params.phone || '',
      }),
    });
    if (!resp.ok) {
      throw new Error(`Live CIBIL API returned HTTP ${resp.status}`);
    }
    const json = (await resp.json()) as Record<string, any>;
    const rawScore = Number(json.score ?? json.cibil_score ?? json.data?.credit_score ?? 0);
    if (rawScore < 300 || rawScore > 900) {
      throw new Error('Live CIBIL API response did not contain a valid 300-900 score.');
    }
    return buildDetailedCibilReport({
      pan,
      entityType: check.entityType,
      applicantName: String(json.name || params.applicantName || 'Applicant'),
      score: rawScore,
      source: 'LIVE_BUREAU_API',
      checkedAt: nowIso,
      overrides: {
        ecn_control_number: String(json.ecn || `ECN-${(hash % 9000000) + 1000000}`),
        active_accounts: json.active_accounts !== undefined ? Number(json.active_accounts) : undefined,
        closed_accounts: json.closed_accounts !== undefined ? Number(json.closed_accounts) : undefined,
        overdue_accounts: json.overdue_accounts !== undefined ? Number(json.overdue_accounts) : undefined,
        total_sanctioned_amount:
          json.total_sanctioned_amount !== undefined ? Number(json.total_sanctioned_amount) : undefined,
        total_current_balance:
          json.total_current_balance !== undefined ? Number(json.total_current_balance) : undefined,
        total_late_payments_count:
          json.total_late_payments_count !== undefined ? Number(json.total_late_payments_count) : undefined,
        credit_utilization_pct:
          json.credit_utilization_pct !== undefined ? Number(json.credit_utilization_pct) : undefined,
        dpd_30_plus_last_12m: json.dpd_30_plus !== undefined ? Number(json.dpd_30_plus) : undefined,
        enquiries_last_6m: json.enquiries_last_6m !== undefined ? Number(json.enquiries_last_6m) : undefined,
        total_enquiries_count:
          json.total_enquiries_count !== undefined ? Number(json.total_enquiries_count) : undefined,
        oldest_tradeline_years:
          json.oldest_tradeline_years !== undefined ? Number(json.oldest_tradeline_years) : undefined,
      },
    });
  }

  // 3. Built-in Deterministic CIBIL Bureau Sandbox API
  let score: number;
  if (PRESET_PAN_SCORES[pan]) {
    score = PRESET_PAN_SCORES[pan];
  } else if (pan.startsWith('EXCEP') || pan.endsWith('9A')) {
    score = 818;
  } else if (pan.startsWith('SUBPR') || pan.endsWith('2B')) {
    score = 615;
  } else if (pan.startsWith('RISKP') || pan.endsWith('0Z')) {
    score = 528;
  } else {
    // Deterministic realistic distribution across 575..845 based on PAN characters
    score = 575 + (hash % 271);
  }

  return buildDetailedCibilReport({
    pan,
    entityType: check.entityType,
    applicantName: params.applicantName?.trim() || 'PAN Holder',
    score,
    source: 'BUREAU_API_SANDBOX',
    checkedAt: nowIso,
  });
}

export function evaluateLoanEligibility(input: {
  pan_number: string;
  cibil_score: number;
  loan_category: LoanCategory;
  asset_type: SecurityAssetType;
  collateral_value: number;
  property_identifier?: string;
  requested_amount: number;
  client_existing_unsecured_principal: number;
  client_existing_secured_principal: number;
  client_has_internal_overdue: boolean;
  existing_mortgaged_on_same_property: number;
  settings: Record<string, string>;
  currency_symbol?: string;
}): EligibilityEvaluation {
  const sym = input.currency_symbol || input.settings.currency_symbol || '₹';
  const fmt = (n: number) => `${sym}${round2(n).toLocaleString('en-IN')}`;

  const cibilScore = Number(input.cibil_score || 0);
  const band = getCibilBand(cibilScore);
  const category: LoanCategory = input.loan_category === 'SECURED' ? 'SECURED' : 'UNSECURED';
  const assetType: SecurityAssetType =
    category === 'SECURED'
      ? input.asset_type && input.asset_type !== 'NONE'
        ? input.asset_type
        : 'PROPERTY_MORTGAGE'
      : 'NONE';

  const collateralValue = category === 'SECURED' ? Math.max(0, round2(Number(input.collateral_value || 0))) : 0;
  const requestedAmount = Math.max(0, round2(Number(input.requested_amount || 0)));
  const propId = String(input.property_identifier || '').trim();

  const minUnsecuredCibil = Number(input.settings.cibil_min_unsecured || 650);
  const unsecExcellent = Number(input.settings.unsecured_limit_excellent || 500000);
  const unsecGood = Number(input.settings.unsecured_limit_good || 300000);
  const unsecFair = Number(input.settings.unsecured_limit_fair || 100000);

  const ltvExcellent = Number(input.settings.property_ltv_excellent || 70);
  const ltvGood = Number(input.settings.property_ltv_good || 60);
  const ltvFair = Number(input.settings.property_ltv_fair || 50);
  const ltvSubprime = Number(input.settings.property_ltv_subprime || 40);

  const checks: UnderwritingCheckItem[] = [];

  // Check 1: PAN & CIBIL Score availability
  if (band === 'UNCHECKED') {
    checks.push({
      id: 'cibil',
      label: 'PAN & CIBIL Bureau Check',
      status: 'FAIL',
      detail: 'CIBIL score has not been checked yet. Enter PAN and run CIBIL check before disbursement.',
    });
    return {
      eligible: false,
      verdict: 'CIBIL_REQUIRED',
      pan_number: normalizePan(input.pan_number),
      cibil_score: 0,
      cibil_band: 'UNCHECKED',
      loan_category: category,
      asset_type: assetType,
      collateral_value: collateralValue,
      property_identifier: propId,
      requested_amount: requestedAmount,
      max_policy_limit: 0,
      existing_exposure_deducted: 0,
      net_available_limit: 0,
      max_allowed_ltv_pct: 0,
      proposed_ltv_pct: 0,
      recommended_monthly_rate: 2.0,
      summary_message: 'CIBIL check required: Please verify borrower PAN & fetch CIBIL score first.',
      checks,
    };
  }

  checks.push({
    id: 'cibil',
    label: `CIBIL Score (${cibilScore} — ${band})`,
    status: cibilScore >= 700 ? 'PASS' : cibilScore >= minUnsecuredCibil ? 'WARN' : category === 'SECURED' ? 'WARN' : 'FAIL',
    detail:
      category === 'UNSECURED' && cibilScore < minUnsecuredCibil
        ? `Score ${cibilScore} is below minimum ${minUnsecuredCibil} required for Unsecured loans.`
        : `Verified PAN ${normalizePan(input.pan_number) || 'on file'} with CIBIL ${cibilScore} (${band}).`,
  });

  // Check 1B: Bureau Late Payments, Total Loans, Closed Loans & Credit Enquiries
  const bureauProfile = enrichCibilReport({
    pan_number: normalizePan(input.pan_number) || 'ABCPS4412K',
    score: cibilScore,
  });
  if (bureauProfile) {
    checks.push({
      id: 'bureau_repayment',
      label: `Bureau Late Payments (${bureauProfile.total_late_payments_count} late • ${bureauProfile.on_time_payment_pct}% on-time)`,
      status:
        bureauProfile.dpd_90_plus_npa_count > 0 || bureauProfile.overdue_accounts > 0
          ? 'FAIL'
          : bureauProfile.total_late_payments_count > 1
          ? 'WARN'
          : 'PASS',
      detail: `${bureauProfile.total_late_payments_count} late payment(s) in 36m (${bureauProfile.dpd_30_plus_last_12m} × 30+ DPD in 12m, ${bureauProfile.dpd_60_plus_count} × 60+ DPD, ${bureauProfile.dpd_90_plus_npa_count} × 90+ DPD) • Overdue bureau accounts: ${bureauProfile.overdue_accounts}.`,
    });

    checks.push({
      id: 'bureau_loans_enquiries',
      label: `Bureau Loans (${bureauProfile.total_loans_count} Total: ${bureauProfile.active_accounts} Active, ${bureauProfile.closed_accounts} Closed) & Enquiries`,
      status:
        bureauProfile.enquiries_last_6m >= 6
          ? 'FAIL'
          : bureauProfile.enquiries_last_6m >= 4
          ? 'WARN'
          : 'PASS',
      detail: `Total loan amount sanctioned: ${fmt(bureauProfile.total_sanctioned_amount)} (Current balance: ${fmt(
        bureauProfile.total_current_balance
      )}) • Credit enquiries: ${bureauProfile.enquiries_last_3m} in 3m, ${bureauProfile.enquiries_last_6m} in 6m, ${
        bureauProfile.total_enquiries_count
      } total.`,
    });
  }

  // Check 2: Internal LendFlow Repayment Discipline
  checks.push({
    id: 'internal_history',
    label: 'Internal Portfolio Overdue Check',
    status: input.client_has_internal_overdue ? 'FAIL' : 'PASS',
    detail: input.client_has_internal_overdue
      ? 'Borrower currently has overdue unpaid interest on an existing loan in your book.'
      : 'Zero overdue installments across active loans in your book.',
  });

  let maxPolicyLimit = 0;
  let existingDeducted = 0;
  let maxAllowedLtvPct = 0;
  let proposedLtvPct = 0;
  let recommendedRate = 2.0;

  if (category === 'UNSECURED') {
    if (cibilScore >= 750) {
      maxPolicyLimit = unsecExcellent;
      recommendedRate = 1.75;
    } else if (cibilScore >= 700) {
      maxPolicyLimit = unsecGood;
      recommendedRate = 2.0;
    } else if (cibilScore >= minUnsecuredCibil) {
      maxPolicyLimit = unsecFair;
      recommendedRate = 2.5;
    } else {
      maxPolicyLimit = 0;
      recommendedRate = 3.0;
    }

    existingDeducted = round2(input.client_existing_unsecured_principal);
    const netAvailable = round2(Math.max(0, maxPolicyLimit - existingDeducted));

    if (maxPolicyLimit === 0) {
      checks.push({
        id: 'limit',
        label: 'Unsecured Credit Limit Policy',
        status: 'FAIL',
        detail: `Unsecured lending is blocked for CIBIL ${cibilScore} (< ${minUnsecuredCibil}). Switch to SECURED (Property Mortgage / Gold) to lend.`,
      });
    } else {
      const withinCap = requestedAmount > 0 && requestedAmount <= netAvailable;
      checks.push({
        id: 'limit',
        label: 'Unsecured CIBIL Tier Cap',
        status: withinCap ? 'PASS' : 'FAIL',
        detail: `CIBIL ${band} cap: ${fmt(maxPolicyLimit)} minus existing unsecured ${fmt(existingDeducted)} = ${fmt(netAvailable)} available.`,
      });
    }

    const eligible =
      !input.client_has_internal_overdue &&
      maxPolicyLimit > 0 &&
      requestedAmount > 0 &&
      requestedAmount <= netAvailable;

    let summary = '';
    if (maxPolicyLimit === 0) {
      const neededPropVal = requestedAmount > 0 ? round2(requestedAmount / (ltvSubprime / 100)) : 0;
      summary = `Declined for Unsecured: CIBIL ${cibilScore} is below ${minUnsecuredCibil}. Convert to a SECURED loan${
        neededPropVal > 0
          ? ` backed by mortgaged property/collateral worth at least ${fmt(neededPropVal)} (${ltvSubprime}% max LTV)`
          : ''
      }.`;
    } else if (input.client_has_internal_overdue) {
      summary = `Hold Disbursement: Client has overdue dues on an existing loan. Clear overdue interest before disbursing new credit.`;
    } else if (requestedAmount > netAvailable) {
      summary = `Exceeds Unsecured Limit: Requested ${fmt(requestedAmount)} exceeds net available unsecured limit of ${fmt(netAvailable)}. Reduce principal to ${fmt(netAvailable)} or mortgage property/collateral as a SECURED loan.`;
    } else {
      summary = `Eligible for Unsecured Disbursement: ${fmt(requestedAmount)} is within net CIBIL ${band} limit of ${fmt(netAvailable)} (Suggested rate: ${recommendedRate}%/mo).`;
    }

    return {
      eligible,
      verdict: eligible
        ? 'ELIGIBLE'
        : maxPolicyLimit === 0 || requestedAmount > netAvailable
        ? 'REDUCE_OR_COLLATERALIZE'
        : 'INELIGIBLE',
      pan_number: normalizePan(input.pan_number),
      cibil_score: cibilScore,
      cibil_band: band,
      loan_category: 'UNSECURED',
      asset_type: 'NONE',
      collateral_value: 0,
      property_identifier: '',
      requested_amount: requestedAmount,
      max_policy_limit: maxPolicyLimit,
      existing_exposure_deducted: existingDeducted,
      net_available_limit: netAvailable,
      max_allowed_ltv_pct: 0,
      proposed_ltv_pct: 0,
      recommended_monthly_rate: recommendedRate,
      summary_message: summary,
      checks,
    };
  }

  // SECURED LOAN (Mortgaged Property / Gold / Asset Pledged)
  let baseLtv = ltvSubprime;
  if (cibilScore >= 750) {
    baseLtv = ltvExcellent;
    recommendedRate = 1.5;
  } else if (cibilScore >= 700) {
    baseLtv = ltvGood;
    recommendedRate = 1.75;
  } else if (cibilScore >= 650) {
    baseLtv = ltvFair;
    recommendedRate = 2.0;
  } else if (cibilScore >= 550) {
    baseLtv = ltvSubprime;
    recommendedRate = 2.25;
  } else {
    baseLtv = Math.min(30, ltvSubprime);
    recommendedRate = 2.5;
  }

  // Liquid Gold / FD can receive +10% LTV bonus capped at 80%; Mortgaged Property uses exact property LTV cap
  if (assetType === 'GOLD_JEWELLERY' || assetType === 'FD_SHARES') {
    maxAllowedLtvPct = Math.min(80, baseLtv + Number(input.settings.other_collateral_ltv_bonus || 10));
  } else {
    maxAllowedLtvPct = baseLtv;
  }

  maxPolicyLimit = round2(collateralValue * (maxAllowedLtvPct / 100));
  existingDeducted = round2(input.existing_mortgaged_on_same_property || 0);
  const netAvailable = round2(Math.max(0, maxPolicyLimit - existingDeducted));

  proposedLtvPct =
    collateralValue > 0
      ? round2(((existingDeducted + requestedAmount) / collateralValue) * 100)
      : 0;

  if (collateralValue <= 0) {
    checks.push({
      id: 'collateral_val',
      label: 'Mortgaged Property / Collateral Valuation',
      status: 'FAIL',
      detail: 'Enter the appraised market value of the mortgaged property or pledged security.',
    });
  } else {
    const withinPropertyCap = requestedAmount > 0 && requestedAmount <= netAvailable;
    checks.push({
      id: 'collateral_val',
      label:
        assetType === 'PROPERTY_MORTGAGE'
          ? `Mortgaged Property LTV Limit (Max ${maxAllowedLtvPct}%)`
          : `Secured Collateral LTV Limit (Max ${maxAllowedLtvPct}%)`,
      status: withinPropertyCap ? 'PASS' : 'FAIL',
      detail:
        existingDeducted > 0
          ? `Property value ${fmt(collateralValue)} × ${maxAllowedLtvPct}% LTV = ${fmt(maxPolicyLimit)} gross cap, minus ${fmt(existingDeducted)} already mortgaged on this property = ${fmt(netAvailable)} available (Proposed combined LTV: ${proposedLtvPct}%).`
          : `Asset value ${fmt(collateralValue)} × ${maxAllowedLtvPct}% CIBIL-adjusted LTV = ${fmt(netAvailable)} max loan limit (Proposed LTV: ${proposedLtvPct}%).`,
    });
  }

  const eligible =
    !input.client_has_internal_overdue &&
    collateralValue > 0 &&
    requestedAmount > 0 &&
    requestedAmount <= netAvailable &&
    cibilScore >= 500;

  let summary = '';
  if (collateralValue <= 0) {
    summary = 'Enter the mortgaged property / collateral market value to compute the maximum Secured loan limit.';
  } else if (cibilScore < 500) {
    summary = `High Credit Risk: CIBIL ${cibilScore} (< 500) requires manual exception review even with property security (Max 30% LTV = ${fmt(netAvailable)}).`;
  } else if (input.client_has_internal_overdue) {
    summary = 'Hold Disbursement: Borrower has unpaid overdue interest on an active loan in your book.';
  } else if (requestedAmount > netAvailable) {
    summary = `Exceeds Mortgaged Property Limit: Proposed LTV is ${proposedLtvPct}% (Max allowed: ${maxAllowedLtvPct}% for CIBIL ${cibilScore}). Maximum eligible loan on this property is ${fmt(netAvailable)}.`;
  } else {
    summary = `Eligible (Secured — ${proposedLtvPct}% LTV): ${fmt(requestedAmount)} is within the ${fmt(netAvailable)} limit (${maxAllowedLtvPct}% max LTV on ${fmt(collateralValue)} asset; suggested rate ${recommendedRate}%/mo).`;
  }

  return {
    eligible,
    verdict: eligible ? 'ELIGIBLE' : collateralValue > 0 && requestedAmount > netAvailable ? 'REDUCE_OR_COLLATERALIZE' : 'INELIGIBLE',
    pan_number: normalizePan(input.pan_number),
    cibil_score: cibilScore,
    cibil_band: band,
    loan_category: 'SECURED',
    asset_type: assetType,
    collateral_value: collateralValue,
    property_identifier: propId,
    requested_amount: requestedAmount,
    max_policy_limit: maxPolicyLimit,
    existing_exposure_deducted: existingDeducted,
    net_available_limit: netAvailable,
    max_allowed_ltv_pct: maxAllowedLtvPct,
    proposed_ltv_pct: proposedLtvPct,
    recommended_monthly_rate: recommendedRate,
    summary_message: summary,
    checks,
  };
}
