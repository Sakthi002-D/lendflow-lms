import type {
  BootstrapData,
  CibilReport,
  ClientSummary,
  ComputedLoan,
  EligibilityEvaluation,
  LedgerEntry,
  LoanCategory,
  LoanDocumentItem,
  SecurityAssetType,
} from './types';

const STORAGE_SERVER_URL_KEY = 'lendflow_api_base_url';

export function getApiBaseUrl(): string {
  const saved = localStorage.getItem(STORAGE_SERVER_URL_KEY);
  if (saved && saved.trim()) {
    return saved.trim().replace(/\/+$/, '');
  }
  return '';
}

export function setApiBaseUrl(url: string): void {
  const cleaned = url.trim().replace(/\/+$/, '');
  if (!cleaned) {
    localStorage.removeItem(STORAGE_SERVER_URL_KEY);
  } else {
    localStorage.setItem(STORAGE_SERVER_URL_KEY, cleaned);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const base = getApiBaseUrl();
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const errJson = await res.json();
      if (errJson?.error) msg = errJson.error;
    } catch {
      // ignore json parse failure
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getBootstrap: () => request<BootstrapData>('/api/bootstrap'),
  getClientLedger: (clientId: number) =>
    request<{ client: ClientSummary; loans: ComputedLoan[]; ledger: LedgerEntry[] }>(
      `/api/clients/${clientId}/ledger`
    ),
  createClient: (payload: Partial<ClientSummary>) =>
    request<ClientSummary>('/api/clients', { method: 'POST', body: JSON.stringify(payload) }),
  updateClient: (id: number, payload: Partial<ClientSummary>) =>
    request<ClientSummary>(`/api/clients/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteClient: (id: number) => request<{ ok: boolean }>(`/api/clients/${id}`, { method: 'DELETE' }),

  createLoan: (payload: Record<string, unknown>) =>
    request<{ id: number; loan_code: string }>('/api/loans', { method: 'POST', body: JSON.stringify(payload) }),
  recordPayment: (loanId: number, payload: Record<string, unknown>) =>
    request(`/api/loans/${loanId}/payment`, { method: 'POST', body: JSON.stringify(payload) }),
  recordTopUp: (loanId: number, payload: Record<string, unknown>) =>
    request(`/api/loans/${loanId}/topup`, { method: 'POST', body: JSON.stringify(payload) }),
  deleteLoan: (loanId: number) =>
    request<{ ok: boolean }>(`/api/loans/${loanId}`, { method: 'DELETE' }),
  deleteTransaction: (txId: number) =>
    request<{ ok: boolean }>(`/api/transactions/${txId}`, { method: 'DELETE' }),

  getLoanDocuments: (loanId: number) =>
    request<LoanDocumentItem[]>(`/api/loans/${loanId}/documents`),
  uploadLoanDocument: (
    loanId: number,
    payload: {
      doc_category: string;
      title: string;
      file_name: string;
      mime_type: string;
      data_base64: string;
      notes?: string;
    }
  ) =>
    request<LoanDocumentItem>(`/api/loans/${loanId}/documents`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteLoanDocument: (docId: number) =>
    request<{ ok: boolean }>(`/api/documents/${docId}`, { method: 'DELETE' }),

  checkCibil: (payload: {
    pan_number: string;
    client_id?: number;
    applicant_name?: string;
    phone?: string;
    manual_override_score?: number;
  }) =>
    request<{ report: CibilReport; updated_client_id: number | null }>('/api/cibil/check', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  checkEligibility: (payload: {
    client_id?: number;
    pan_number?: string;
    cibil_score?: number;
    loan_category: LoanCategory;
    asset_type: SecurityAssetType;
    collateral_value: number;
    property_identifier?: string;
    requested_amount: number;
  }) =>
    request<EligibilityEvaluation>('/api/loans/check-eligibility', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  reminderAction: (payload: {
    reminder_key?: string;
    keys?: string[];
    action: 'READ' | 'UNREAD' | 'SNOOZE' | 'DISMISS' | 'MARK_ALL_READ';
    snooze_days?: number;
  }) => request<{ ok: boolean }>('/api/reminders/action', { method: 'POST', body: JSON.stringify(payload) }),

  updateSettings: (payload: Record<string, string>) =>
    request<{ ok: boolean }>('/api/settings', { method: 'PUT', body: JSON.stringify(payload) }),
  seedDemo: () => request<{ ok: boolean }>('/api/admin/seed-demo', { method: 'POST' }),
  clearAll: () => request<{ ok: boolean }>('/api/admin/clear-all', { method: 'POST' }),
};

export function getDocumentFileUrl(docId: number, download = false): string {
  const base = getApiBaseUrl();
  return `${base}/api/documents/${docId}/file${download ? '?download=1' : ''}`;
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatMoney(amount: number, symbol = '₹'): string {
  const num = Number(amount || 0);
  const locale = symbol === '₹' ? 'en-IN' : 'en-US';
  return `${symbol}${num.toLocaleString(locale, {
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Formats an ISO YYYY-MM-DD calendar date using Temporal.PlainDate without timezone drift.
 */
export function formatPlainDate(isoDate: string | null | undefined): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return '—';
  const TemporalApi = (globalThis as any).Temporal;
  if (TemporalApi?.PlainDate) {
    const pd = TemporalApi.PlainDate.from(isoDate);
    return `${String(pd.day).padStart(2, '0')} ${MONTH_SHORT[pd.month - 1]} ${pd.year}`;
  }
  const [y, m, d] = isoDate.split('-').map(Number);
  return `${String(d).padStart(2, '0')} ${MONTH_SHORT[(m || 1) - 1]} ${y}`;
}

/**
 * Computes next recurring monthly due date using Temporal.PlainDate.add({ months: 1 }, { overflow: 'constrain' }).
 */
export function previewNextMonthlyDueDate(disbursementIso: string, dueDay?: number): string {
  if (!disbursementIso || !/^\d{4}-\d{2}-\d{2}$/.test(disbursementIso)) return '—';
  const TemporalApi = (globalThis as any).Temporal;
  if (!TemporalApi?.PlainDate) return disbursementIso;
  const start = TemporalApi.PlainDate.from(disbursementIso);
  let next = start.add({ months: 1 }, { overflow: 'constrain' });
  if (dueDay && dueDay !== start.day) {
    next = next.with({ day: Math.min(Math.max(dueDay, 1), 31) }, { overflow: 'constrain' });
    if (TemporalApi.PlainDate.compare(next, start) <= 0) {
      next = next.add({ months: 1 }, { overflow: 'constrain' });
    }
  }
  return formatPlainDate(next.toString());
}

export const SECURITY_ASSET_OPTIONS: Array<{ value: SecurityAssetType; label: string; shortLabel: string }> = [
  { value: 'PROPERTY_MORTGAGE', label: 'Property Mortgage (Land / House / Shop)', shortLabel: 'Property Mortgage' },
  { value: 'GOLD_JEWELLERY', label: 'Gold / Bullion Pledge', shortLabel: 'Gold Pledge' },
  { value: 'VEHICLE', label: 'Vehicle RC Hypothecation', shortLabel: 'Vehicle' },
  { value: 'FD_SHARES', label: 'Fixed Deposit / Shares', shortLabel: 'FD / Shares' },
  { value: 'OTHER_COLLATERAL', label: 'Other Tangible Asset', shortLabel: 'Other Asset' },
];

export function formatAssetTypeLabel(assetType?: string): string {
  const found = SECURITY_ASSET_OPTIONS.find((a) => a.value === assetType);
  return found ? found.shortLabel : assetType && assetType !== 'NONE' ? assetType : 'Unsecured';
}
