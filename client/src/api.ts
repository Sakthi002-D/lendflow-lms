import type {
  BootstrapData,
  ClientSummary,
  ComputedLoan,
  LedgerEntry,
  LoanChangeLogItem,
  LoanDocumentItem,
  LoanEditChanges,
  LoanEditPreview,
  ReversalPreview,
  SecurityAssetType,
  SettlementQuote,
  TransactionItem,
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

// ---------------------------------------------------------------------------
// Auth session: token kept in memory and in localStorage so a refresh keeps the session.
// ---------------------------------------------------------------------------

const STORAGE_AUTH_KEY = 'lendflow_auth_session';

export interface AuthSession {
  token: string;
  username: string;
}

function loadSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_AUTH_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed.token === 'string' && typeof parsed.username === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

let session: AuthSession | null = loadSession();
const sessionListeners = new Set<(s: AuthSession | null) => void>();

export function getSession(): AuthSession | null {
  return session;
}

function setSession(next: AuthSession | null): void {
  session = next;
  if (next) localStorage.setItem(STORAGE_AUTH_KEY, JSON.stringify(next));
  else localStorage.removeItem(STORAGE_AUTH_KEY);
  sessionListeners.forEach((fn) => fn(next));
}

/** Subscribe to sign-in / sign-out (including automatic sign-out on a 401). Returns unsubscribe. */
export function onSessionChange(fn: (s: AuthSession | null) => void): () => void {
  sessionListeners.add(fn);
  return () => sessionListeners.delete(fn);
}

export function logout(): void {
  setSession(null);
}

export async function login(username: string, password: string): Promise<AuthSession> {
  const res = await fetch(`${getApiBaseUrl()}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.token) {
    throw new Error(body?.error || `Sign-in failed (${res.status})`);
  }
  const next = { token: String(body.token), username: String(body.user?.username ?? username) };
  setSession(next);
  return next;
}

/** fetch() against the API with the Bearer token; any 401 signs the user out. */
async function authFetch(path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (session) headers.set('Authorization', `Bearer ${session.token}`);
  const res = await fetch(`${getApiBaseUrl()}${path}`, { ...init, headers });
  if (res.status === 401 && session) setSession(null);
  return res;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await authFetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    let code: string | undefined;
    try {
      const errJson = await res.json();
      if (errJson?.error) msg = errJson.error;
      if (typeof errJson?.code === 'string') code = errJson.code;
    } catch {
      // ignore json parse failure
    }
    throw new ApiError(msg, res.status, code);
  }
  return res.json() as Promise<T>;
}

/** Error from the API, with the HTTP status and an optional machine-readable code. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

/**
 * Runs a payment / top-up request; if the server flags it as an identical entry recorded moments
 * ago (double click, retry), asks the user before sending it again with allow_duplicate.
 */
export async function withDuplicateConfirm<T>(send: (allowDuplicate: boolean) => Promise<T>): Promise<T | null> {
  try {
    return await send(false);
  } catch (err) {
    if (err instanceof ApiError && err.code === 'DUPLICATE_PAYMENT') {
      if (!window.confirm(`${err.message}\n\nRecord it again?`)) return null;
      return send(true);
    }
    throw err;
  }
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
  // Receipts are never deleted: they are reversed (kept on record with a reason).
  reversePreview: (txId: number) =>
    request<ReversalPreview>(`/api/transactions/${txId}/reverse-preview`, { method: 'POST', body: '{}' }),
  reverseTransaction: (txId: number, reason: string) =>
    request<{ loan_status: string }>(`/api/transactions/${txId}/reverse`, {
      method: 'POST',
      body: JSON.stringify({ reason, confirm: true }),
    }),

  getSettlementQuote: (loanId: number, date: string) =>
    request<SettlementQuote>(`/api/loans/${loanId}/settlement-quote?date=${encodeURIComponent(date)}`),
  settleLoan: (loanId: number, payload: Record<string, unknown>) =>
    request<{ loan_code: string; status: string; closed_date: string; receipts: TransactionItem[] }>(
      `/api/loans/${loanId}/settle`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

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

  /** What a loan correction would change, without saving. */
  previewLoanEdit: (loanId: number, changes: LoanEditChanges) =>
    request<LoanEditPreview>(`/api/loans/${loanId}/edit-preview`, {
      method: 'POST',
      body: JSON.stringify({ changes }),
    }),
  /** Saves a loan correction. Financial changes need confirm: true and a reason. */
  updateLoan: (loanId: number, changes: LoanEditChanges, reason: string, confirm: boolean) =>
    request<{ loan: ComputedLoan; preview: LoanEditPreview }>(`/api/loans/${loanId}`, {
      method: 'PUT',
      body: JSON.stringify({ changes, reason, confirm }),
    }),
  getLoanHistory: (loanId: number) => request<LoanChangeLogItem[]>(`/api/loans/${loanId}/history`),

  /** Saves (or replaces) a client's profile photo. data_base64 is a data: URL or plain base64. */
  uploadClientPhoto: (clientId: number, payload: { mime_type: string; data_base64: string }) =>
    request<{ ok: boolean; photo_version: string }>(`/api/clients/${clientId}/photo`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteClientPhoto: (clientId: number) =>
    request<{ ok: boolean }>(`/api/clients/${clientId}/photo`, { method: 'DELETE' }),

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

/** Downloads a stored document with the Bearer token (plain links cannot send it). */
export async function fetchDocumentBlob(docId: number): Promise<Blob> {
  const res = await authFetch(`/api/documents/${docId}/file`);
  if (!res.ok) {
    let msg = `Could not load document (${res.status})`;
    try {
      const errJson = await res.json();
      if (errJson?.error) msg = errJson.error;
    } catch {
      // ignore json parse failure
    }
    throw new Error(msg);
  }
  return res.blob();
}

/** Downloads a client's profile photo with the Bearer token. */
export async function fetchClientPhotoBlob(clientId: number): Promise<Blob> {
  const res = await authFetch(`/api/clients/${clientId}/photo`);
  if (!res.ok) throw new Error(`Could not load the photo (${res.status})`);
  return res.blob();
}

/** Saves a Blob as a file through a temporary object URL. */
export function saveBlobAsFile(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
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
/**
 * First interest period for the New loan form (same rule as the server engine):
 * due day = loan day -> one full month; own due day -> month 1 ends on the first such day after the
 * loan date and is charged by days (days / days in a full month from the loan date).
 */
export function previewFirstPeriod(
  disbursementIso: string,
  dueDay: number | undefined,
  principal: number,
  monthlyRate: number
): { dueIso: string; days: number; monthDays: number; proRata: boolean; interest: number } | null {
  if (!disbursementIso || !/^\d{4}-\d{2}-\d{2}$/.test(disbursementIso)) return null;
  const TemporalApi = (globalThis as any).Temporal;
  if (!TemporalApi?.PlainDate) return null;
  const start = TemporalApi.PlainDate.from(disbursementIso);
  const fullMonth = start.add({ months: 1 }, { overflow: 'constrain' });
  let due = fullMonth;
  if (dueDay && dueDay !== start.day) {
    const day = Math.min(Math.max(dueDay, 1), 31);
    due = start.with({ day }, { overflow: 'constrain' });
    if (TemporalApi.PlainDate.compare(due, start) <= 0) due = fullMonth.with({ day }, { overflow: 'constrain' });
  }
  const days = start.until(due, { largestUnit: 'days' }).days;
  const monthDays = start.until(fullMonth, { largestUnit: 'days' }).days;
  const full = (principal * monthlyRate) / 100;
  const proRata = days !== monthDays;
  const interest = Math.round((proRata ? (full * days) / monthDays : full) * 100) / 100;
  return { dueIso: due.toString(), days, monthDays, proRata, interest };
}

export function previewNextMonthlyDueDate(disbursementIso: string, dueDay?: number): string {
  const p = previewFirstPeriod(disbursementIso, dueDay, 0, 0);
  return p ? formatPlainDate(p.dueIso) : '—';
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
