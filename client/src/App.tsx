import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  Wallet,
  Landmark,
  TrendingUp,
  Bell,
  FileSpreadsheet,
  Plus,
  IndianRupee,
  ArrowUpRight,
  ArrowDownLeft,
  AlertTriangle,
  Clock,
  CheckCircle2,
  FileText,
  Share2,
  Download,
  Search,
  ChevronDown,
  PanelLeftClose,
  PanelLeftOpen,
  ArrowLeft,
  Sun,
  Moon,
  Settings,
  CalendarClock,
  RefreshCw,
  Edit3,
  PlusCircle,
  Sparkles,
  Paperclip,
  Camera,
  X,
  ShieldCheck,
  ShieldAlert,
  Lock,
  Unlock,
  Building2,
  LogOut,
  Phone,
  Mail,
  CreditCard,
  MapPin,
} from 'lucide-react';
import type {
  BootstrapData,
  ClientSummary,
  ComputedLoan,
  EligibilityEvaluation,
  LedgerEntry,
  LoanCategory,
  ReminderItem,
  SecurityAssetType,
  TransactionItem,
} from './types';
import {
  SECURITY_ASSET_OPTIONS,
  api,
  formatAssetTypeLabel,
  formatFileSize,
  formatMoney,
  formatPlainDate,
  getApiBaseUrl,
  getSession,
  logout,
  onSessionChange,
  previewNextMonthlyDueDate,
  setApiBaseUrl,
} from './api';
import type { AuthSession } from './api';
import { LoginScreen } from './components/LoginScreen';
import {
  exportClientLedgerToExcel,
  generateClientLedgerPdf,
  generatePaymentReceiptPdf,
} from './exports';
import { triggerDeviceReminders } from './notifications';
import { ProcessedScanPayload, processScannedFile } from './scanUtils';
import {
  EligibilityCheckerView,
  PrefillLoanDisbursement,
  getCibilBandBadgeClass,
} from './components/EligibilityCheckerView';
import { DOC_CATEGORIES, LoanDocumentsModal, formatCategoryLabel } from './components/LoanDocumentsModal';
import { ModalDialog } from './components/ModalDialog';
import { ToastMessage, ToastStack } from './components/ToastStack';
import { Home } from './components/Home';
import { MoreView } from './components/MoreView';
import { EmptyState } from './components/EmptyState';
import { LoansList } from './components/LoansList';

type NavTab = 'dashboard' | 'eligibility' | 'clients' | 'loans' | 'reminders' | 'settings';

interface ClientEditorFormProps {
  editingClient: ClientSummary | null;
  prefill: { pan: string; name: string } | null;
  submitting: boolean;
  onSubmit: React.FormEventHandler<HTMLFormElement>;
  onCancel: () => void;
}

const ClientEditorForm: React.FC<ClientEditorFormProps> = ({ editingClient, prefill, submitting, onSubmit, onCancel }) => (
  <form onSubmit={onSubmit} method="POST" action="/api/clients">
    <div className="lf-field">
      <label htmlFor="client-name" className="lf-label">Client Full Name *</label>
      <input id="client-name" name="full_name" type="text" required autoFocus autoComplete="name" defaultValue={editingClient?.full_name || prefill?.name || ''} className="lf-input" />
      <div className="lf-error-msg">Please enter the client&apos;s full name.</div>
    </div>

    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div className="lf-field">
        <label htmlFor="client-phone" className="lf-label">Mobile / Phone Number *</label>
        <input id="client-phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" required defaultValue={editingClient?.phone || ''} className="lf-input" />
        <div className="lf-error-msg">Phone number is required.</div>
      </div>
      <div className="lf-field">
        <label htmlFor="client-pan" className="lf-label">PAN Number (for CIBIL Score API)</label>
        <input id="client-pan" name="pan_number" type="text" maxLength={10} pattern="^[A-Za-z]{5}[0-9]{4}[A-Za-z]{1}$" defaultValue={editingClient?.pan_number || prefill?.pan || ''} placeholder="ABCPS4412K" autoCorrect="off" autoCapitalize="characters" spellCheck={false} className="lf-input font-mono uppercase" />
        <div className="lf-error-msg">Enter a valid 10-character Indian PAN (e.g. ABCPS4412K).</div>
      </div>
    </div>

    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div className="lf-field">
        <label htmlFor="client-email" className="lf-label">Email (Optional)</label>
        <input id="client-email" name="email" type="email" autoComplete="email" defaultValue={editingClient?.email || ''} className="lf-input" />
        <div className="lf-error-msg">Please enter a valid email address.</div>
      </div>
      <div className="lf-field">
        <label htmlFor="client-idref" className="lf-label">Other KYC / Reference (Aadhaar, Guarantor)</label>
        <input id="client-idref" name="id_proof_ref" type="text" defaultValue={editingClient?.id_proof_ref || ''} autoCorrect="off" autoCapitalize="off" spellCheck={false} className="lf-input" />
      </div>
    </div>

    <div className="lf-field">
      <label htmlFor="client-address" className="lf-label">Address</label>
      <textarea id="client-address" name="address" rows={3} autoComplete="street-address" defaultValue={editingClient?.address || ''} className="lf-input" />
    </div>

    <div className="lf-field">
      <label htmlFor="client-notes" className="lf-label">Lender Notes</label>
      <textarea id="client-notes" name="notes" rows={3} defaultValue={editingClient?.notes || ''} className="lf-input" />
    </div>

    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
      <button type="button" onClick={onCancel} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">Cancel</button>
      <button type="submit" disabled={submitting} className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60">
        {submitting ? 'Saving...' : editingClient ? 'Save Client Changes' : 'Save Client'}
      </button>
    </div>
  </form>
);

const PAYMENT_MODES = [
  { value: 'UPI', label: 'UPI / GPay' },
  { value: 'BANK_TRANSFER', label: 'Bank / NEFT' },
  { value: 'CASH', label: 'Cash' },
  { value: 'CHEQUE', label: 'Cheque' },
];

/** Shows the login screen until there is a session; any 401 from the API signs out. */
export const App: React.FC = () => {
  const [session, setSessionState] = useState<AuthSession | null>(() => getSession());
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(
    () =>
      onSessionChange((next) => {
        // Keep "You have signed out." from the Logout button; otherwise it was a 401 / expiry.
        setNotice((n) => (next ? null : n ?? 'Your session ended. Please sign in again.'));
        setSessionState(next);
      }),
    []
  );

  useEffect(() => {
    // The login page is always light, whatever theme the dashboard uses.
    if (!session) document.documentElement.classList.remove('dark');
  }, [session]);

  if (!session) return <LoginScreen notice={notice} />;

  const handleLogout = () => {
    setNotice('You have signed out.');
    logout();
  };

  return <LendFlowApp key={session.token} username={session.username} onLogout={handleLogout} />;
};

const LendFlowApp: React.FC<{ username: string; onLogout: () => void }> = ({ username, onLogout }) => {
  const [data, setData] = useState<BootstrapData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem('lendflow_theme');
    if (saved) return saved === 'dark';
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  });

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const pushToast = useCallback((text: string, tone: ToastMessage['tone'] = 'success') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
  }, []);
  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('lendflow_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  // Client detail ledger state
  const [selectedClientId, setSelectedClientId] = useState<number | null>(null);
  const [clientLedgerData, setClientLedgerData] = useState<{
    client: ClientSummary;
    loans: ComputedLoan[];
    ledger: LedgerEntry[];
  } | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);

  // Filters
  const [clientSearch, setClientSearch] = useState('');
  const [clientFilter, setClientFilter] = useState<'ALL' | 'OVERDUE' | 'ACTIVE' | 'SETTLED'>('ALL');
  const [clientSort, setClientSort] = useState<'NAME_ASC' | 'OUTSTANDING_DESC' | 'NEWEST'>('NAME_ASC');
  const [loanSearch, setLoanSearch] = useState('');
  const [loanFilter, setLoanFilter] = useState<
    'ALL' | 'ACTIVE' | 'SECURED' | 'UNSECURED' | 'OVERDUE' | 'DUE_SOON' | 'CLOSED'
  >('ALL');
  const [reminderFilter, setReminderFilter] = useState<'ALL' | 'OVERDUE' | 'DUE_TODAY' | 'UPCOMING'>('ALL');
  const [receiptSearch, setReceiptSearch] = useState('');

  // Modal states
  const [clientModalOpen, setClientModalOpen] = useState(false);
  const [clientPageOpen, setClientPageOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<ClientSummary | null>(null);
  const [prefillNewClientPan, setPrefillNewClientPan] = useState<{ pan: string; name: string } | null>(null);

  const [loanModalOpen, setLoanModalOpen] = useState(false);
  const [preselectedLoanClientId, setPreselectedLoanClientId] = useState<number | null>(null);

  const [paymentLoan, setPaymentLoan] = useState<ComputedLoan | null>(null);
  const [topUpLoan, setTopUpLoan] = useState<ComputedLoan | null>(null);
  const [scheduleLoan, setScheduleLoan] = useState<ComputedLoan | null>(null);
  const [docsModalLoan, setDocsModalLoan] = useState<ComputedLoan | null>(null);
  const [lastCreatedTx, setLastCreatedTx] = useState<TransactionItem | null>(null);
  const [confirmResetMode, setConfirmResetMode] = useState<'CLEAR' | 'DEMO' | null>(null);

  const [submitting, setSubmitting] = useState(false);

  const refreshData = useCallback(async () => {
    try {
      setLoadError(null);
      const res = await api.getBootstrap();
      setData(res);
    } catch (err: any) {
      setLoadError(err?.message || 'Unable to connect to LendFlow API server.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadClientDetail = useCallback(async (clientId: number) => {
    setSelectedClientId(clientId);
    setLedgerLoading(true);
    try {
      const detail = await api.getClientLedger(clientId);
      setClientLedgerData(detail);
    } catch (err: any) {
      pushToast(err?.message || 'Failed to load client ledger', 'error');
    } finally {
      setLedgerLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    refreshData();
  }, [refreshData]);

  useEffect(() => {
    if (selectedClientId && data) {
      api.getClientLedger(selectedClientId).then(setClientLedgerData).catch(() => {});
    }
  }, [data, selectedClientId]);

  const currency = data?.settings?.currency_symbol || '₹';

  // Loan form state
  const [loanClientId, setLoanClientId] = useState<string>('');
  const [loanCategory, setLoanCategory] = useState<LoanCategory>('UNSECURED');
  const [loanAssetType, setLoanAssetType] = useState<SecurityAssetType>('PROPERTY_MORTGAGE');
  const [loanPropertyId, setLoanPropertyId] = useState<string>('');
  const [loanCollateralValue, setLoanCollateralValue] = useState<string>('');
  const [loanPrincipal, setLoanPrincipal] = useState<string>('');
  const [loanRate, setLoanRate] = useState<string>('2.0');
  const [loanInterestType, setLoanInterestType] = useState<'REDUCING' | 'FIXED'>('REDUCING');
  const [loanDisbDate, setLoanDisbDate] = useState<string>('');
  const [loanDueDay, setLoanDueDay] = useState<string>('');
  const [loanMaturityDate, setLoanMaturityDate] = useState<string>('');
  const [loanMode, setLoanMode] = useState<string>('BANK_TRANSFER');
  const [loanRefNo, setLoanRefNo] = useState<string>('');
  const [loanCollateral, setLoanCollateral] = useState<string>('');
  const [loanNotes, setLoanNotes] = useState<string>('');
  const [newLoanScans, setNewLoanScans] = useState<ProcessedScanPayload[]>([]);
  const [newLoanDocCat, setNewLoanDocCat] = useState<string>('PROMISSORY_NOTE');

  // Inline CIBIL & Pre-Disbursement Eligibility state inside Lend New Loan modal
  const [modalPanInput, setModalPanInput] = useState<string>('');
  const [modalCheckingCibil, setModalCheckingCibil] = useState(false);
  const [modalEligibility, setModalEligibility] = useState<EligibilityEvaluation | null>(null);
  const [loanPolicyOverride, setLoanPolicyOverride] = useState(false);
  const [loanOverrideReason, setLoanOverrideReason] = useState('');

  const openNewLoanModal = (clientId?: number, prefill?: PrefillLoanDisbursement) => {
    setClientPageOpen(false);
    const todayIso = data?.today || new Date().toISOString().slice(0, 10);
    const resolvedClientId = prefill?.clientId || clientId || data?.clients[0]?.id || '';
    const clientObj = data?.clients.find((c) => String(c.id) === String(resolvedClientId));
    setPreselectedLoanClientId(Number(resolvedClientId) || null);
    setLoanClientId(String(resolvedClientId));
    setModalPanInput(clientObj?.pan_number || '');
    setLoanCategory(prefill?.loanCategory || 'UNSECURED');
    setLoanAssetType(
      prefill?.assetType && prefill.assetType !== 'NONE' ? prefill.assetType : 'PROPERTY_MORTGAGE'
    );
    setLoanPropertyId(prefill?.propertyIdentifier || '');
    setLoanCollateralValue(prefill?.collateralValue ? String(prefill.collateralValue) : '');
    setLoanPrincipal(prefill?.principal ? String(prefill.principal) : '');
    setLoanRate(prefill?.monthlyRate ? String(prefill.monthlyRate) : '2.0');
    setLoanInterestType('REDUCING');
    setLoanDisbDate(todayIso);
    setLoanDueDay(String(Number(todayIso.split('-')[2] || 1)));
    setLoanMaturityDate('');
    setLoanMode('BANK_TRANSFER');
    setLoanRefNo('');
    setLoanCollateral(prefill?.collateralNote || '');
    setLoanNotes('');
    setNewLoanScans([]);
    setNewLoanDocCat('PROMISSORY_NOTE');
    setLoanPolicyOverride(false);
    setLoanOverrideReason('');
    setLoanModalOpen(true);
  };

  useEffect(() => {
    if (!loanModalOpen || !loanClientId) {
      setModalEligibility(null);
      return;
    }
    const timer = window.setTimeout(() => {
      api
        .checkEligibility({
          client_id: Number(loanClientId),
          loan_category: loanCategory,
          asset_type: loanCategory === 'SECURED' ? loanAssetType : 'NONE',
          collateral_value: loanCategory === 'SECURED' ? Number(loanCollateralValue || 0) : 0,
          property_identifier: loanCategory === 'SECURED' ? loanPropertyId : '',
          requested_amount: Number(loanPrincipal || 0),
        })
        .then(setModalEligibility)
        .catch(() => {});
    }, 150);
    return () => window.clearTimeout(timer);
  }, [
    loanModalOpen,
    loanClientId,
    loanCategory,
    loanAssetType,
    loanCollateralValue,
    loanPropertyId,
    loanPrincipal,
    data,
  ]);

  useEffect(() => {
    if (loanModalOpen) window.scrollTo({ top: 0 });
  }, [loanModalOpen]);

  // Payment form state
  const [payDate, setPayDate] = useState<string>('');
  const [payInterest, setPayInterest] = useState<string>('0');
  const [payPrincipal, setPayPrincipal] = useState<string>('0');
  const [payMode, setPayMode] = useState<string>('UPI');
  const [payRefNo, setPayRefNo] = useState<string>('');
  const [payNotes, setPayNotes] = useState<string>('');
  const [payType, setPayType] = useState<'REPAYMENT' | 'WAIVER'>('REPAYMENT');

  const openPaymentModal = (loan: ComputedLoan) => {
    const todayIso = data?.today || new Date().toISOString().slice(0, 10);
    const suggestedInt =
      loan.accrued_interest_unpaid > 0
        ? loan.accrued_interest_unpaid
        : loan.next_due_amount > 0
        ? loan.next_due_amount
        : 0;
    setPaymentLoan(loan);
    setPayDate(todayIso);
    setPayInterest(String(suggestedInt));
    setPayPrincipal('0');
    setPayMode('UPI');
    setPayRefNo('');
    setPayNotes('');
    setPayType('REPAYMENT');
  };

  // Filtered lists
  const filteredClients = useMemo(() => {
    if (!data) return [];
    const clients = data.clients.filter((c) => {
      if (clientFilter === 'OVERDUE' && !c.has_overdue) return false;
      if (clientFilter === 'ACTIVE' && c.active_loans_count === 0) return false;
      if (clientFilter === 'SETTLED' && c.active_loans_count > 0) return false;
      if (clientSearch.trim()) {
        const q = clientSearch.toLowerCase();
        return (
          c.full_name.toLowerCase().includes(q) ||
          c.phone.toLowerCase().includes(q) ||
          c.code.toLowerCase().includes(q) ||
          String(c.id).includes(q) ||
          (c.pan_number || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
    return clients.sort((a, b) => {
      if (clientSort === 'OUTSTANDING_DESC') return b.total_outstanding - a.total_outstanding;
      if (clientSort === 'NEWEST') return b.created_at.localeCompare(a.created_at);
      return a.full_name.localeCompare(b.full_name);
    });
  }, [data, clientFilter, clientSearch, clientSort]);

  const filteredLoans = useMemo(() => {
    if (!data) return [];
    return data.loans.filter((l) => {
      if (loanFilter === 'ACTIVE' && l.status !== 'ACTIVE') return false;
      if (loanFilter === 'SECURED' && l.loan_category !== 'SECURED') return false;
      if (loanFilter === 'UNSECURED' && l.loan_category !== 'UNSECURED') return false;
      if (loanFilter === 'OVERDUE' && l.health_status !== 'OVERDUE' && l.health_status !== 'DUE_TODAY')
        return false;
      if (loanFilter === 'DUE_SOON' && l.health_status !== 'DUE_SOON') return false;
      if (loanFilter === 'CLOSED' && l.status !== 'CLOSED') return false;
      if (loanSearch.trim()) {
        const q = loanSearch.toLowerCase();
        return (
          l.loan_code.toLowerCase().includes(q) ||
          (l.client_name || '').toLowerCase().includes(q) ||
          (l.collateral_note || '').toLowerCase().includes(q) ||
          (l.property_identifier || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [data, loanFilter, loanSearch]);

  const filteredReminders = useMemo(() => {
    if (!data) return [];
    return data.reminders.filter((r) => {
      if (reminderFilter === 'ALL') return true;
      return r.category === reminderFilter;
    });
  }, [data, reminderFilter]);

  const filteredTransactions = useMemo(() => {
    if (!data) return [];
    if (!receiptSearch.trim()) return data.transactions;
    const q = receiptSearch.toLowerCase();
    return data.transactions.filter(
      (t) =>
        t.receipt_no.toLowerCase().includes(q) ||
        (t.client_name || '').toLowerCase().includes(q) ||
        (t.loan_code || '').toLowerCase().includes(q) ||
        t.payment_mode.toLowerCase().includes(q)
    );
  }, [data, receiptSearch]);

  const loansMap = useMemo(() => {
    const map = new Map<number, ComputedLoan>();
    data?.loans.forEach((l) => map.set(l.id, l));
    return map;
  }, [data]);

  // Handlers
  const handleSaveClient = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const panRaw = String(fd.get('pan_number') || '')
      .toUpperCase()
      .replace(/\s+/g, '')
      .trim();
    const payload = {
      full_name: String(fd.get('full_name') || ''),
      phone: String(fd.get('phone') || ''),
      email: String(fd.get('email') || ''),
      address: String(fd.get('address') || ''),
      pan_number: panRaw,
      id_proof_ref: String(fd.get('id_proof_ref') || ''),
      notes: String(fd.get('notes') || ''),
    };
    setSubmitting(true);
    try {
      if (editingClient) {
        await api.updateClient(editingClient.id, payload);
        pushToast(`Updated client ${payload.full_name}`);
      } else {
        const created = await api.createClient(payload);
        if (panRaw && /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(panRaw)) {
          await api
            .checkCibil({
              pan_number: panRaw,
              client_id: created.id,
              applicant_name: created.full_name,
              phone: created.phone,
            })
            .catch(() => {});
        }
        pushToast(`Added client ${created.full_name} (${created.code})`);
        if (loanModalOpen) {
          setLoanClientId(String(created.id));
          setModalPanInput(panRaw);
        }
      }
      setClientModalOpen(false);
      setClientPageOpen(false);
      setEditingClient(null);
      setPrefillNewClientPan(null);
      await refreshData();
    } catch (err: any) {
      pushToast(err?.message || 'Failed to save client', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleModalInlineCibilCheck = async () => {
    const cleanedPan = modalPanInput.toUpperCase().replace(/\s+/g, '').trim();
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(cleanedPan)) {
      pushToast('Enter a valid 10-character PAN (e.g. ABCPS4412K).', 'error');
      return;
    }
    setModalCheckingCibil(true);
    try {
      const res = await api.checkCibil({
        pan_number: cleanedPan,
        client_id: loanClientId ? Number(loanClientId) : undefined,
      });
      pushToast(`Verified PAN ${res.report.pan_number} • CIBIL ${res.report.score} (${res.report.score_band})`);
      await refreshData();
    } catch (err: any) {
      pushToast(err?.message || 'CIBIL check failed', 'error');
    } finally {
      setModalCheckingCibil(false);
    }
  };

  const handleCreateLoan = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const createdLoan = await api.createLoan({
        client_id: Number(loanClientId),
        principal_disbursed: Number(loanPrincipal),
        monthly_interest_rate: Number(loanRate),
        interest_type: loanInterestType,
        disbursement_date: loanDisbDate,
        due_day: Number(loanDueDay),
        maturity_date: loanMaturityDate,
        loan_category: loanCategory,
        asset_type: loanCategory === 'SECURED' ? loanAssetType : 'NONE',
        property_identifier: loanCategory === 'SECURED' ? loanPropertyId : '',
        collateral_value: loanCategory === 'SECURED' ? Number(loanCollateralValue || 0) : 0,
        payment_mode: loanMode,
        reference_no: loanRefNo,
        collateral_note: loanCollateral,
        notes: loanNotes,
        policy_override: loanPolicyOverride,
        override_reason: loanOverrideReason,
      });

      for (const scan of newLoanScans) {
        await api.uploadLoanDocument(createdLoan.id, {
          doc_category: scan.doc_category,
          title: scan.title,
          file_name: scan.file_name,
          mime_type: scan.mime_type,
          data_base64: scan.data_base64,
        });
      }

      setLoanModalOpen(false);
      pushToast(
        newLoanScans.length > 0
          ? `${loanCategory} Loan ${createdLoan.loan_code} disbursed with ${newLoanScans.length} scanned doc(s)!`
          : `New ${loanCategory.toLowerCase()} loan ${createdLoan.loan_code} disbursed & ledger updated!`
      );
      setNewLoanScans([]);
      await refreshData();
    } catch (err: any) {
      pushToast(err?.message || 'Failed to disburse loan', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!paymentLoan) return;
    setSubmitting(true);
    try {
      const created = (await api.recordPayment(paymentLoan.id, {
        tx_date: payDate,
        interest_component: Number(payInterest || 0),
        principal_component: Number(payPrincipal || 0),
        tx_type: payType,
        payment_mode: payMode,
        reference_no: payRefNo,
        notes: payNotes,
      })) as TransactionItem;

      const enrichedTx: TransactionItem = {
        ...created,
        total_amount: Number(created.total_amount),
        interest_component: Number(created.interest_component),
        principal_component: Number(created.principal_component),
        balance_principal_after: Number(created.balance_principal_after),
        loan_code: paymentLoan.loan_code,
        client_name: paymentLoan.client_name,
        client_phone: paymentLoan.client_phone,
      };
      setPaymentLoan(null);
      setLastCreatedTx(enrichedTx);
      pushToast(`Payment recorded (${enrichedTx.receipt_no})!`);
      await refreshData();
    } catch (err: any) {
      pushToast(err?.message || 'Failed to record payment', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTopUp = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!topUpLoan) return;
    const fd = new FormData(e.currentTarget);
    setSubmitting(true);
    try {
      await api.recordTopUp(topUpLoan.id, {
        tx_date: String(fd.get('tx_date') || data?.today),
        amount: Number(fd.get('amount') || 0),
        payment_mode: String(fd.get('payment_mode') || 'BANK_TRANSFER'),
        reference_no: String(fd.get('reference_no') || ''),
        notes: String(fd.get('notes') || ''),
      });
      setTopUpLoan(null);
      pushToast(`Principal top-up added to ${topUpLoan.loan_code}`);
      await refreshData();
    } catch (err: any) {
      pushToast(err?.message || 'Failed to record top-up', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReminderAction = async (
    item: ReminderItem,
    action: 'READ' | 'SNOOZE' | 'DISMISS'
  ) => {
    try {
      await api.reminderAction({ reminder_key: item.reminder_key, action, snooze_days: 3 });
      pushToast(
        action === 'SNOOZE'
          ? 'Reminder snoozed for 3 days'
          : action === 'DISMISS'
          ? 'Reminder dismissed'
          : 'Marked as read',
        'info'
      );
      await refreshData();
    } catch (err: any) {
      pushToast(err?.message || 'Failed to update reminder', 'error');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const customApiUrl = String(fd.get('custom_api_url') || '');
    setApiBaseUrl(customApiUrl);

    setSubmitting(true);
    try {
      await api.updateSettings({
        business_name: String(fd.get('business_name') || ''),
        lender_name: String(fd.get('lender_name') || ''),
        lender_phone: String(fd.get('lender_phone') || ''),
        currency_symbol: String(fd.get('currency_symbol') || '₹'),
        upcoming_reminder_days: String(fd.get('upcoming_reminder_days') || '7'),
        cibil_min_unsecured: String(fd.get('cibil_min_unsecured') || '650'),
        unsecured_limit_excellent: String(fd.get('unsecured_limit_excellent') || '500000'),
        unsecured_limit_good: String(fd.get('unsecured_limit_good') || '300000'),
        unsecured_limit_fair: String(fd.get('unsecured_limit_fair') || '100000'),
        property_ltv_excellent: String(fd.get('property_ltv_excellent') || '70'),
        property_ltv_good: String(fd.get('property_ltv_good') || '60'),
        property_ltv_fair: String(fd.get('property_ltv_fair') || '50'),
        property_ltv_subprime: String(fd.get('property_ltv_subprime') || '40'),
        cibil_live_api_url: String(fd.get('cibil_live_api_url') || ''),
        cibil_live_api_key: String(fd.get('cibil_live_api_key') || ''),
      });
      pushToast('Settings & credit policy limits saved!');
      await refreshData();
    } catch (err: any) {
      pushToast(err?.message || 'Failed to save settings', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const renderSecurityBadge = (loan: ComputedLoan) => {
    if (loan.loan_category === 'SECURED') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800">
          <Lock className="w-3 h-3" />
          Secured • {formatAssetTypeLabel(loan.asset_type)}
          {loan.current_ltv_pct > 0 ? ` (${loan.current_ltv_pct}% LTV)` : ''}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800">
        <Unlock className="w-3 h-3" />
        Unsecured
      </span>
    );
  };

  // Health badge renderer
  const renderLoanBadge = (loan: ComputedLoan) => {
    if (loan.health_status === 'CLOSED') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
          <CheckCircle2 className="w-3.5 h-3.5" /> Closed
        </span>
      );
    }
    if (loan.health_status === 'OVERDUE') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-red-100 text-red-800 dark:bg-red-950/80 dark:text-red-300">
          <AlertTriangle className="w-3.5 h-3.5" /> Overdue ({loan.max_days_overdue}d)
        </span>
      );
    }
    if (loan.health_status === 'DUE_TODAY') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-900 dark:bg-amber-950/80 dark:text-amber-300">
          <Clock className="w-3.5 h-3.5" /> Due Today
        </span>
      );
    }
    if (loan.health_status === 'DUE_SOON') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-sky-100 text-sky-800 dark:bg-sky-950/80 dark:text-sky-300">
          <CalendarClock className="w-3.5 h-3.5" /> Due Soon
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300">
        <CheckCircle2 className="w-3.5 h-3.5" /> Current
      </span>
    );
  };

  if (loading) {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center gap-3 bg-slate-50 dark:bg-slate-950">
        <div className="w-11 h-11 rounded-2xl bg-emerald-600 flex items-center justify-center text-white shadow-lg animate-pulse">
          <IndianRupee className="w-6 h-6" />
        </div>
        <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
          Loading LendFlow Portfolio &amp; Reminders...
        </p>
        {/* Skeleton preview of the dashboard */}
        <div aria-hidden className="mt-4 w-full max-w-3xl space-y-4 px-4">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="lf-skeleton h-24 rounded-xl" />
            ))}
          </div>
          <div className="lf-skeleton h-12 rounded-xl" />
          <div className="lf-skeleton h-12 rounded-xl" />
          <div className="lf-skeleton h-12 rounded-xl" />
        </div>
      </div>
    );
  }

  if (loadError || !data) {
    return (
      <div className="min-h-dvh flex items-center justify-center p-6 bg-slate-50 dark:bg-slate-950">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-xl">
          <div className="flex items-center gap-3 text-red-600 dark:text-red-400 mb-3">
            <AlertTriangle className="w-6 h-6 shrink-0" />
            <h1 className="text-lg font-bold">Cannot Reach LendFlow Server</h1>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400 mb-4">{loadError}</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              setApiBaseUrl(String(fd.get('api_url') || ''));
              setLoading(true);
              refreshData();
            }}
            className="space-y-3"
          >
            <div>
              <label htmlFor="recovery-api-url" className="lf-label">
                Server URL (for Android APK / Remote LAN)
              </label>
              <input
                id="recovery-api-url"
                name="api_url"
                type="url"
                defaultValue={getApiBaseUrl()}
                placeholder="http://192.168.1.10:4050 (leave blank on Web)"
                className="lf-input"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
              />
            </div>
            <button
              type="submit"
              className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center justify-center gap-2"
            >
              <RefreshCw className="w-4 h-4" /> Retry Connection
            </button>
          </form>
        </div>
      </div>
    );
  }

  const kpis = data.portfolio_kpis;
  const urgentCount = kpis.overdue_count + kpis.due_today_count;
  const badgeCount = kpis.unread_reminders_count || urgentCount;

  const navItems: Array<{ id: NavTab; label: string; shortLabel: string; icon: React.ReactNode; badge?: number }> = [
    {
      id: 'dashboard',
      label: 'Home',
      shortLabel: 'Home',
      icon: <LayoutDashboard className="w-5 h-5" />,
      badge: urgentCount > 0 ? urgentCount : undefined,
    },
    { id: 'clients', label: 'Clients', shortLabel: 'Clients', icon: <Users className="w-5 h-5" /> },
    { id: 'loans', label: 'Loans', shortLabel: 'Loans', icon: <Wallet className="w-5 h-5" /> },
    { id: 'settings', label: 'More', shortLabel: 'More', icon: <Settings className="w-5 h-5" /> },
  ];

  // Eligibility and Reminders pages are reached from "More"; highlight More while on them.
  const navActive: NavTab = activeTab === 'eligibility' || activeTab === 'reminders' ? 'settings' : activeTab;
  const pageTitles: Record<NavTab, string> = {
    dashboard: 'Home',
    clients: 'Clients',
    loans: 'Loans',
    settings: 'More',
    eligibility: 'Eligibility & CIBIL',
    reminders: 'All reminders',
  };

  const handleNavSelect = (tab: NavTab) => {
    setLoanModalOpen(false);
    setClientPageOpen(false);
    setClientModalOpen(false);
    setActiveTab(tab);
    if (tab !== 'clients') {
      setSelectedClientId(null);
      setClientLedgerData(null);
    }
  };

  const openClientPage = (client: ClientSummary | null = null, prefill: { pan: string; name: string } | null = null) => {
    setEditingClient(client);
    setPrefillNewClientPan(prefill);
    setSelectedClientId(null);
    setClientLedgerData(null);
    setClientModalOpen(false);
    setClientPageOpen(true);
    setLoanModalOpen(false);
    setActiveTab('clients');
  };

  const liveMonthlyInterestPreview =
    Number(loanPrincipal) > 0 && Number(loanRate) >= 0
      ? Math.round(Number(loanPrincipal) * (Number(loanRate) / 100) * 100) / 100
      : 0;

  return (
    <div className="min-h-dvh flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className={`relative hidden lg:flex lg:flex-col shrink-0 dark border-r border-slate-800 bg-black text-white sticky top-0 h-dvh transition-[width] duration-200 ${sidebarCollapsed ? 'w-[76px]' : 'lg:w-68 xl:w-72'}`}>
        <div className={`p-4 border-b border-white/10 flex items-center ${sidebarCollapsed ? 'justify-center' : 'gap-3'}`}>
          <div className="w-10 h-10 rounded-xl bg-black text-[#FFBB00] ring-2 ring-inset ring-[#FFBB00] flex items-center justify-center font-bold text-lg">
            {currency}
          </div>
          {!sidebarCollapsed && <div className="min-w-0 flex-1">
            <div className="font-bold text-base truncate">{data.settings.business_name || 'LendFlow LMS'}</div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
              Web &amp; Android Loan Manager
            </div>
          </div>}
          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(true)}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          )}
        </div>
        {sidebarCollapsed && (
          <button
            type="button"
            onClick={() => setSidebarCollapsed(false)}
            aria-label="Expand sidebar"
            title="Expand sidebar"
            className="mx-auto -mt-2 mb-2 rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        )}

        <div className={`p-4 space-y-2 ${sidebarCollapsed ? 'px-3' : ''}`}>
          <button
            type="button"
            onClick={() => openNewLoanModal()}
            title={sidebarCollapsed ? 'Lend New Loan' : undefined}
            className={`w-full rounded-xl bg-emerald-600 py-2.5 text-white font-semibold text-sm shadow-sm flex items-center justify-center transition-colors hover:bg-emerald-700 ${sidebarCollapsed ? 'px-2' : 'gap-2 px-4'}`}
          >
            <Plus className="w-4 h-4 shrink-0" /> {!sidebarCollapsed && 'Lend New Loan'}
          </button>
          <button
            type="button"
            onClick={() => {
              if (loanModalOpen) {
                setEditingClient(null);
                setClientModalOpen(true);
              } else {
                openClientPage();
              }
            }}
            title={sidebarCollapsed ? 'Add New Client' : undefined}
            className={`w-full rounded-xl border border-slate-200 py-2 text-sm font-medium transition-colors hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800 ${sidebarCollapsed ? 'px-2' : 'flex items-center justify-center gap-2 px-4'}`}
          >
            {sidebarCollapsed ? <Users className="mx-auto h-4 w-4 text-emerald-600" /> : <><Users className="h-4 w-4 text-emerald-600" /> Add New Client</>}
          </button>
        </div>

        <nav aria-label="Main navigation" className="flex-1 mx-3 pt-3 pb-2 space-y-1 overflow-y-auto border-t border-white/10">
          {navItems.map((item) => {
            const active = navActive === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavSelect(item.id)}
                title={sidebarCollapsed ? item.label : undefined}
                className={`relative w-full flex items-center ${sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-3.5'} py-2.5 rounded-xl text-sm font-medium transition-colors ${
                  active
                    ? 'bg-[#003F88] text-white font-semibold before:absolute before:left-0 before:inset-y-2 before:w-[3px] before:rounded-r before:bg-[#FFBB00]'
                    : 'text-slate-400 hover:bg-white/5 hover:text-white'
                }`}
              >
                <span className={`flex items-center ${sidebarCollapsed ? '' : 'gap-3'}`}>
                  {item.icon}
                  {!sidebarCollapsed && item.label}
                </span>
                {item.badge !== undefined && (
                  <span className={`px-2 py-0.5 text-xs font-bold rounded-full bg-red-600 text-white ${sidebarCollapsed ? 'absolute -right-1 -top-1' : ''}`}>
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <div className={`flex items-center ${sidebarCollapsed ? 'justify-center' : 'justify-between'} text-xs text-slate-500 dark:text-slate-400 pt-1`}>
            {!sidebarCollapsed && <span>As of {formatPlainDate(data.today)}</span>}
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label="Toggle color theme"
              className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800"
            >
              {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
          <div className={`flex items-center ${sidebarCollapsed ? 'justify-center' : 'gap-2'} pt-1`}>
            {!sidebarCollapsed && (
              <div className="min-w-0 flex-1 text-xs">
                <div className="text-slate-500 dark:text-slate-400">Signed in as</div>
                <div className="font-semibold text-white truncate" title={username}>{username}</div>
              </div>
            )}
            <button
              type="button"
              onClick={onLogout}
              aria-label="Log out"
              title="Log out"
              className={`shrink-0 rounded-lg border border-white/15 text-xs font-semibold text-slate-200 transition-colors hover:border-[#FFBB00] hover:text-[#FFBB00] flex items-center gap-1.5 ${sidebarCollapsed ? 'p-2' : 'px-2.5 py-1.5'}`}
            >
              <LogOut className="w-4 h-4" />
              {!sidebarCollapsed && 'Logout'}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 pb-20 lg:pb-8">
        {/* Mobile / Android Top App Bar */}
        <header className="sticky top-0 z-20 bg-white/90 dark:bg-slate-900/90 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 py-3 lg:px-8 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {(loanModalOpen || clientPageOpen || activeTab === 'eligibility' || activeTab === 'reminders') && (
              <button
                type="button"
                onClick={() => {
                  if (loanModalOpen) setLoanModalOpen(false);
                  else if (clientPageOpen) { setClientPageOpen(false); setEditingClient(null); setPrefillNewClientPan(null); }
                  else handleNavSelect('settings');
                }}
                aria-label="Back"
                className="p-2 -ml-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}
            <div className="lg:hidden w-9 h-9 rounded-xl bg-black text-[#FFBB00] ring-2 ring-inset ring-[#FFBB00] flex items-center justify-center font-bold shrink-0">
              {currency}
            </div>
            <div className="min-w-0">
              <h1 className="lf-page-title truncate">
                {selectedClientId && activeTab === 'clients'
                  ? clientLedgerData?.client.full_name || 'Client Ledger'
                  : loanModalOpen
                  ? 'New loan'
                  : clientPageOpen
                  ? editingClient ? 'Edit client' : 'Add new client'
                  : pageTitles[activeTab]}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 hidden sm:block">
                {data.settings.business_name}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openNewLoanModal()}
              className="lg:hidden inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold"
            >
              <Plus className="w-4 h-4" />
              <span>New loan</span>
            </button>

            <button
              type="button"
              onClick={() => handleNavSelect('reminders')}
              aria-label={badgeCount > 0 ? `Reminders, ${badgeCount} unread` : 'Reminders'}
              className="relative p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Bell className="w-5 h-5" />
              {badgeCount > 0 && (
                <span className="absolute -right-1 -top-1 min-w-[18px] rounded-full bg-red-600 px-1 text-center text-[10px] font-bold leading-[18px] text-white">
                  {badgeCount > 9 ? '9+' : badgeCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label="Toggle dark mode"
              className="lg:hidden p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {darkMode ? <Sun className="w-5 h-5 text-amber-400" /> : <Moon className="w-5 h-5" />}
            </button>
          </div>
        </header>

        <main
          className={`flex-1 min-w-0 w-full py-5 space-y-6 ${
            loanModalOpen || clientPageOpen
              ? 'max-w-none mx-0 px-6 lg:px-8'
              : 'px-4 lg:px-8'
          }`}
        >
          {loanModalOpen && (
            <section aria-label="New loan" className="w-full min-w-0">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-8">
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white">New loan</h2>
                <p className="mt-1 mb-6 text-sm text-slate-500 dark:text-slate-400">
                  Monthly interest. Principal can be repaid any time.
                </p>
        <form onSubmit={handleCreateLoan} method="POST" action="/api/loans">
          <div className="lf-field">
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="loan-client" className="lf-label !mb-0">
                Client *
              </label>
              <button
                type="button"
                onClick={() => {
                  setEditingClient(null);
                  setClientModalOpen(true);
                }}
                className="text-xs font-semibold text-emerald-600 hover:underline"
              >
                + New client
              </button>
            </div>
            <select
              id="loan-client"
              name="client_id"
              required
              value={loanClientId}
              onChange={(e) => {
                const nextId = e.target.value;
                setLoanClientId(nextId);
                const found = data.clients.find((c) => String(c.id) === nextId);
                setModalPanInput(found?.pan_number || '');
                setLoanPolicyOverride(false);
              }}
              className="lf-input"
            >
              <option value="" disabled>
                Choose a client...
              </option>
              {data.clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name} ({c.code} • {c.cibil_score >= 300 ? `CIBIL ${c.cibil_score}` : 'No CIBIL'})
                </option>
              ))}
            </select>

            {/* Inline Borrower PAN & CIBIL Score Verification Bar */}
            {loanClientId && (() => {
              const selectedClient = data.clients.find((c) => String(c.id) === String(loanClientId));
              if (!selectedClient) return null;
              if (selectedClient.cibil_score >= 300) {
                return (
                  <div className="mt-2 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                    <span
                      className={`px-2 py-0.5 rounded-full font-semibold border ${getCibilBandBadgeClass(
                        selectedClient.cibil_band
                      )}`}
                    >
                      CIBIL {selectedClient.cibil_score}
                    </span>
                  </div>
                );
              }
              const rep = selectedClient.cibil_report;
              return (
                <div className="mt-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                      {selectedClient.cibil_score >= 300 ? (
                        <>
                          <span className="font-mono font-semibold">{selectedClient.pan_number || 'PAN Linked'}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full font-bold border ${getCibilBandBadgeClass(
                              selectedClient.cibil_band
                            )}`}
                          >
                            CIBIL {selectedClient.cibil_score} ({selectedClient.cibil_band})
                          </span>
                        </>
                      ) : (
                        <span className="text-amber-700 dark:text-amber-400 font-semibold">
                          CIBIL Score unchecked — verify borrower PAN before disbursing:
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        maxLength={10}
                        value={modalPanInput}
                        onChange={(e) => setModalPanInput(e.target.value.toUpperCase())}
                        placeholder="PAN e.g. ABCPS4412K"
                        aria-label="Borrower PAN for CIBIL check"
                        autoCorrect="off"
                        autoCapitalize="characters"
                        spellCheck={false}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs uppercase w-32"
                      />
                      <button
                        type="button"
                        disabled={modalCheckingCibil}
                        onClick={handleModalInlineCibilCheck}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-semibold text-xs whitespace-nowrap"
                      >
                        {modalCheckingCibil
                          ? 'Checking...'
                          : selectedClient.cibil_score >= 300
                          ? 'Refresh CIBIL'
                          : 'Check CIBIL'}
                      </button>
                    </div>
                  </div>

                  {rep && (
                    <div className="pt-2 border-t border-slate-200/80 dark:border-slate-700/80 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                      <span>
                        Bureau Loans: <strong>{rep.total_loans_count} Total</strong> ({rep.active_accounts} Active,{' '}
                        {rep.closed_accounts} Closed)
                      </span>
                      <span>
                        Total Loan Amt: <strong>{formatMoney(rep.total_sanctioned_amount, currency)}</strong>
                      </span>
                      <span
                        className={
                          rep.total_late_payments_count > 0
                            ? 'text-red-600 dark:text-red-400 font-semibold'
                            : 'text-emerald-600 dark:text-emerald-400 font-semibold'
                        }
                      >
                        Late Payments: {rep.total_late_payments_count} ({rep.on_time_payment_pct}% on-time)
                      </span>
                      <span>
                        Credit Enquiries: <strong>{rep.enquiries_last_6m} in 6m</strong> ({rep.total_enquiries_count}{' '}
                        total)
                      </span>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="lf-field">
              <label htmlFor="loan-principal" className="lf-label">
                Amount ({currency}) *
              </label>
              <input
                id="loan-principal"
                name="principal_disbursed"
                type="text"
                inputMode="decimal"
                pattern="^[0-9]+(\.[0-9]{1,2})?$"
                required
                autoFocus={Boolean(preselectedLoanClientId)}
                value={loanPrincipal}
                onChange={(e) => setLoanPrincipal(e.target.value)}
                placeholder="e.g. 200000"
                className="lf-input font-bold"
              />
              <div className="lf-error-msg">Enter a valid positive principal amount.</div>
            </div>

            <div className="lf-field">
              <label htmlFor="loan-rate" className="lf-label">
                Monthly Interest Rate (% / month) *
              </label>
              <input
                id="loan-rate"
                name="monthly_interest_rate"
                type="text"
                inputMode="decimal"
                pattern="^[0-9]+(\.[0-9]{1,3})?$"
                required
                value={loanRate}
                onChange={(e) => setLoanRate(e.target.value)}
                className="lf-input font-bold"
              />
              <span className="text-[11px] text-slate-500 mt-1 block">
                Equivalent to {((Number(loanRate) || 0) * 12).toFixed(2)}% per annum
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="lf-field">
              <label htmlFor="loan-disb-date" className="lf-label">
                Start date *
              </label>
              <input
                id="loan-disb-date"
                name="disbursement_date"
                type="date"
                required
                value={loanDisbDate}
                onChange={(e) => {
                  setLoanDisbDate(e.target.value);
                  const d = Number(e.target.value.split('-')[2] || 1);
                  if (d) setLoanDueDay(String(d));
                }}
                className="lf-input"
              />
            </div>

            <div className="lf-field">
              <span className="lf-label">Interest basis</span>
              <div className="grid grid-cols-2 gap-2">
                {([
                  ['REDUCING', 'Reducing'],
                  ['FIXED', 'Fixed'],
                ] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setLoanInterestType(value)}
                    aria-pressed={loanInterestType === value}
                    className={`rounded-xl border px-3 py-2.5 text-sm font-medium transition-colors ${
                      loanInterestType === value
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="lf-hint">
                {loanInterestType === 'REDUCING'
                  ? 'Interest drops as principal is repaid.'
                  : 'Flat interest on the original principal.'}
              </p>
            </div>
          </div>

          {/* Live Schedule Preview */}
          {liveMonthlyInterestPreview > 0 && (
            <div className="mb-4 p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-emerald-800 dark:text-emerald-300 font-semibold">
                  Monthly Interest Receivable:
                </span>{' '}
                <strong className="text-sm text-emerald-950 dark:text-white">
                  {formatMoney(liveMonthlyInterestPreview, currency)} / month
                </strong>
              </div>
              <div className="text-emerald-800 dark:text-emerald-300">
                1st Due Date: <strong>{previewNextMonthlyDueDate(loanDisbDate, Number(loanDueDay))}</strong>
              </div>
            </div>
          )}

          <div className="lf-field overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900/60">
            <label className="flex items-center justify-between gap-4 px-4 py-4 sm:px-5 cursor-pointer">
              <span className="flex min-w-0 items-center gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"><Lock className="h-5 w-5" /></span>
                <span>
                  <span className="block text-sm font-semibold text-slate-900 dark:text-white">Secured loan</span>
                  <span className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">Backed by property, gold or other collateral</span>
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-3">
              <span className="relative inline-flex h-6 w-11 shrink-0">
                <input
                  type="checkbox"
                  role="switch"
                  name="loan_category"
                  checked={loanCategory === 'SECURED'}
                  onChange={(e) => {
                    setLoanCategory(e.target.checked ? 'SECURED' : 'UNSECURED');
                    setLoanPolicyOverride(false);
                  }}
                  className="peer sr-only"
                />
                <span className="absolute inset-0 rounded-full bg-slate-300 dark:bg-slate-700 transition-colors peer-checked:bg-emerald-600 peer-focus-visible:ring-2 peer-focus-visible:ring-emerald-500 peer-focus-visible:ring-offset-2" />
                <span className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
              </span>
              <ChevronDown className={`h-4 w-4 text-slate-400 transition-transform duration-300 ${loanCategory === 'SECURED' ? 'rotate-180' : ''}`} />
              </span>
            </label>
            {loanCategory === 'SECURED' && (
              <div className="lf-accordion-panel border-t border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/30 sm:p-5 space-y-5">
                <div>
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 block mb-2.5">
                    Pledged Collateral / Asset Type
                  </span>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                    {SECURITY_ASSET_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setLoanAssetType(opt.value)}
                        aria-pressed={loanAssetType === opt.value}
                        className={`min-h-11 rounded-xl border px-3 py-2.5 text-left text-xs sm:text-sm font-semibold transition-all duration-200 ${
                          loanAssetType === opt.value
                            ? 'bg-emerald-600 text-white border-emerald-500 shadow-sm ring-1 ring-emerald-400'
                            : 'bg-white hover:border-emerald-400 hover:bg-emerald-50/60 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-emerald-950/30'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="loan-collateral-val" className="lf-label text-xs">
                      Assessed Collateral / Property Value ({currency}) *
                    </label>
                    <input
                      id="loan-collateral-val"
                      type="text"
                      inputMode="decimal"
                      pattern="^[0-9]+(\.[0-9]{1,2})?$"
                      required={loanCategory === 'SECURED'}
                      value={loanCollateralValue}
                      onChange={(e) => setLoanCollateralValue(e.target.value)}
                      placeholder="e.g. 900000"
                      className="lf-input font-bold"
                    />
                  </div>

                  <div>
                    <label htmlFor="loan-prop-id" className="lf-label text-xs">
                      Property / Asset Unique ID (Merged Property Cap)
                    </label>
                    <input
                      id="loan-prop-id"
                      type="text"
                      value={loanPropertyId}
                      onChange={(e) => setLoanPropertyId(e.target.value.toUpperCase())}
                      placeholder="e.g. PROP-CBE-GANDHIPURAM-18"
                      autoCorrect="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      className="lf-input font-mono text-xs uppercase"
                    />
                  </div>
                </div>

                {data.mortgaged_properties.length > 0 && (
                  <div className="text-xs space-y-1">
                    <span className="text-[11px] font-semibold text-slate-500 block">
                      Link / Merge with Already-Mortgaged Property (auto-deducts existing active loan balance):
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {data.mortgaged_properties.map((mp) => (
                        <button
                          key={mp.property_identifier}
                          type="button"
                          onClick={() => {
                            setLoanPropertyId(mp.property_identifier);
                            setLoanCollateralValue(String(mp.collateral_value));
                            if (mp.asset_type && mp.asset_type !== 'NONE') {
                              setLoanAssetType(mp.asset_type as SecurityAssetType);
                            }
                            if (!loanCollateral && mp.collateral_note) {
                              setLoanCollateral(mp.collateral_note);
                            }
                          }}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono inline-flex items-center gap-1 ${
                            loanPropertyId === mp.property_identifier
                              ? 'bg-emerald-700 text-white border-emerald-700'
                              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <Building2 className="w-3 h-3" />
                          {mp.property_identifier} (Mortgaged: {formatMoney(mp.mortgaged_principal, currency)})
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Live Pre-Disbursement Eligibility Gate */}
          {modalEligibility &&
            ((Number(loanPrincipal) > 0 && !modalEligibility.eligible) || loanCategory === 'SECURED') && (
            <div
              role="status"
              aria-live="polite"
              className={`mb-4 p-3.5 rounded-xl border text-xs space-y-2.5 ${
                modalEligibility.eligible
                  ? 'bg-emerald-50/70 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800'
                  : modalEligibility.verdict === 'REDUCE_OR_COLLATERALIZE'
                  ? 'bg-amber-50/80 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800'
                  : 'bg-red-50/80 dark:bg-red-950/40 border-red-300 dark:border-red-800'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-sm flex items-center gap-1.5">
                  {modalEligibility.eligible ? (
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                  )}
                  <span>
                    Pre-Disbursement Gate:{' '}
                    {modalEligibility.verdict === 'ELIGIBLE'
                      ? 'ELIGIBLE FOR DISBURSEMENT'
                      : modalEligibility.verdict === 'REDUCE_OR_COLLATERALIZE'
                      ? 'EXCEEDS LIMIT — REDUCE OR ADD COLLATERAL'
                      : modalEligibility.verdict === 'CIBIL_REQUIRED'
                      ? 'PAN CIBIL CHECK REQUIRED'
                      : 'INELIGIBLE BY CREDIT POLICY'}
                  </span>
                </div>

                <div className="font-semibold">
                  Net Eligible Cap:{' '}
                  <strong className="text-sm">{formatMoney(modalEligibility.net_available_limit, currency)}</strong>
                  {modalEligibility.loan_category === 'SECURED' && modalEligibility.max_allowed_ltv_pct > 0 && (
                    <span className="text-slate-500 ml-1">
                      (Max {modalEligibility.max_allowed_ltv_pct}% LTV • Proposed {modalEligibility.proposed_ltv_pct}%)
                    </span>
                  )}
                </div>
              </div>

              <p className="text-slate-700 dark:text-slate-300">{modalEligibility.summary_message}</p>

              {/* Progress utilization bar using native <progress class="lf-progress"> */}
              {modalEligibility.max_policy_limit > 0 && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400">
                    <span>
                      {modalEligibility.loan_category === 'SECURED'
                        ? `Cumulative Property / Collateral Utilization (Prior Mortgaged: ${formatMoney(modalEligibility.existing_exposure_deducted, currency)})`
                        : `Unsecured CIBIL Cap Utilization (Active Unsecured: ${formatMoney(modalEligibility.existing_exposure_deducted, currency)})`}
                    </span>
                    <span className="font-mono font-semibold">
                      {formatMoney(
                        modalEligibility.existing_exposure_deducted + Number(loanPrincipal || 0),
                        currency
                      )}{' '}
                      / {formatMoney(modalEligibility.max_policy_limit, currency)}
                    </span>
                  </div>
                  <progress
                    aria-label="Credit limit utilization"
                    className={`lf-progress ${
                      modalEligibility.eligible ? 'lf-progress--emerald' : 'lf-progress--red'
                    }`}
                    value={Math.min(
                      modalEligibility.max_policy_limit,
                      modalEligibility.existing_exposure_deducted + Number(loanPrincipal || 0)
                    )}
                    max={modalEligibility.max_policy_limit}
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {!modalEligibility.eligible && modalEligibility.net_available_limit > 0 && (
                  <button
                    type="button"
                    onClick={() => setLoanPrincipal(String(modalEligibility.net_available_limit))}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                  >
                    Cap Principal to {formatMoney(modalEligibility.net_available_limit, currency)}
                  </button>
                )}
                {!modalEligibility.eligible && modalEligibility.loan_category === 'UNSECURED' && (
                  <button
                    type="button"
                    onClick={() => setLoanCategory('SECURED')}
                    className="px-2.5 py-1 rounded-lg border border-emerald-600 text-emerald-800 dark:text-emerald-300 font-semibold"
                  >
                    Switch to Secured (Collateral / Mortgage)
                  </button>
                )}
                {modalEligibility.recommended_monthly_rate > 0 &&
                  Number(loanRate) !== modalEligibility.recommended_monthly_rate && (
                    <button
                      type="button"
                      onClick={() => setLoanRate(String(modalEligibility.recommended_monthly_rate))}
                      className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                    >
                      Apply Suggested Rate ({modalEligibility.recommended_monthly_rate}%/mo)
                    </button>
                  )}
              </div>

              {!modalEligibility.eligible && (
                <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
                  <label className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={loanPolicyOverride}
                      onChange={(e) => setLoanPolicyOverride(e.target.checked)}
                      className="accent-amber-600 w-4 h-4"
                    />
                    <span>Approve Disbursement with Lender Policy Override (logged on loan record)</span>
                  </label>
                  {loanPolicyOverride && (
                    <input
                      type="text"
                      required
                      value={loanOverrideReason}
                      onChange={(e) => setLoanOverrideReason(e.target.value)}
                      placeholder="Enter override justification (e.g. Personal guarantor / additional plot deed held)"
                      aria-label="Policy override reason"
                      className="lf-input text-xs"
                    />
                  )}
                </div>
              )}
            </div>
          )}

          <details className="group mb-4 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition-colors open:border-emerald-700/40 dark:border-slate-700 dark:bg-slate-900/60">
            <summary className="flex cursor-pointer select-none list-none items-center justify-between gap-4 px-4 py-4 marker:hidden sm:px-5 [&::-webkit-details-marker]:hidden">
              <span className="flex min-w-0 items-center gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-emerald-300"><Settings className="h-5 w-5" /></span>
                <span><span className="block text-sm font-semibold text-slate-900 dark:text-white">More options</span><span className="mt-0.5 block text-xs font-normal text-slate-500 dark:text-slate-400">Due day, maturity, payment mode, notes and documents</span></span>
              </span>
              <ChevronDown className="h-4 w-4 shrink-0 text-slate-400 transition-transform duration-300 group-open:rotate-180" />
            </summary>
            <div className="lf-accordion-panel space-y-4 border-t border-slate-200 bg-slate-50/70 px-4 pb-5 pt-4 dark:border-slate-800 dark:bg-slate-950/30 sm:px-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="lf-field">
              <label htmlFor="loan-due-day" className="lf-label">
                Monthly Due Day (1–31)
              </label>
              <input
                id="loan-due-day"
                name="due_day"
                type="text"
                inputMode="numeric"
                pattern="^([1-9]|[12][0-9]|3[01])$"
                required
                value={loanDueDay}
                onChange={(e) => setLoanDueDay(e.target.value)}
                className="lf-input"
              />
            </div>

            <div className="lf-field">
              <label htmlFor="loan-maturity" className="lf-label">
                Target Maturity (Optional)
              </label>
              <input
                id="loan-maturity"
                name="maturity_date"
                type="date"
                value={loanMaturityDate}
                onChange={(e) => setLoanMaturityDate(e.target.value)}
                className="lf-input"
              />
            </div>
              </div>

          <fieldset className="lf-field">
            <legend className="lf-label">Disbursement Payment Mode</legend>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {PAYMENT_MODES.map((m) => (
                <label
                  key={m.value}
                  className="flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer has-[:checked]:border-emerald-600 has-[:checked]:bg-emerald-50 dark:has-[:checked]:bg-emerald-950/60"
                >
                  <input
                    type="radio"
                    name="payment_mode"
                    value={m.value}
                    checked={loanMode === m.value}
                    onChange={() => setLoanMode(m.value)}
                    className="accent-emerald-600"
                  />
                  <span>{m.label}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="lf-field">
              <label htmlFor="loan-collateral" className="lf-label">
                Security / Collateral Note
              </label>
              <input
                id="loan-collateral"
                name="collateral_note"
                type="text"
                value={loanCollateral}
                onChange={(e) => setLoanCollateral(e.target.value)}
                placeholder="Promissory note, Cheque #, Gold, etc."
                className="lf-input"
              />
            </div>

            <div className="lf-field">
              <label htmlFor="loan-ref" className="lf-label">
                UTR / Cheque / Reference #
              </label>
              <input
                id="loan-ref"
                name="reference_no"
                type="text"
                value={loanRefNo}
                onChange={(e) => setLoanRefNo(e.target.value)}
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                className="lf-input"
              />
            </div>
          </div>

          {/* Scanned Documents Attachment inside New Loan */}
          <div className="lf-field p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                  <Paperclip className="w-3.5 h-3.5 text-emerald-600" />
                  Attach Scanned Documents (Optional)
                </div>
                <p className="text-[11px] text-slate-500">
                  Promissory note, signed cheque, agreement, or KYC scan (auto-enhanced for clarity)
                </p>
              </div>

              <div className="flex items-center gap-2">
                <div>
                  <input
                    id="new-loan-camera-scan"
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={async (e) => {
                      if (!e.target.files?.length) return;
                      const item = await processScannedFile(
                        e.target.files[0],
                        'ENHANCED_SCAN',
                        newLoanDocCat
                      );
                      setNewLoanScans((prev) => [...prev, item]);
                      e.target.value = '';
                    }}
                    className="visually-hidden"
                  />
                  <label
                    htmlFor="new-loan-camera-scan"
                    className="lf-file-trigger inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5" /> Camera Scan
                  </label>
                </div>

                <div>
                  <input
                    id="new-loan-file-scan"
                    type="file"
                    accept="application/pdf,image/*"
                    multiple
                    onChange={async (e) => {
                      if (!e.target.files?.length) return;
                      const items: ProcessedScanPayload[] = [];
                      for (const f of Array.from(e.target.files)) {
                        items.push(await processScannedFile(f, 'ENHANCED_SCAN', newLoanDocCat));
                      }
                      setNewLoanScans((prev) => [...prev, ...items]);
                      e.target.value = '';
                    }}
                    className="visually-hidden"
                  />
                  <label
                    htmlFor="new-loan-file-scan"
                    className="lf-file-trigger inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold cursor-pointer"
                  >
                    + PDF / Image
                  </label>
                </div>
              </div>
            </div>

            <fieldset>
              <legend className="sr-only">Default Document Category</legend>
              <div className="flex flex-wrap gap-1.5">
                {DOC_CATEGORIES.map((cat) => (
                  <label
                    key={cat.value}
                    className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold cursor-pointer has-[:checked]:border-emerald-600 has-[:checked]:bg-emerald-50 dark:has-[:checked]:bg-emerald-950/70"
                  >
                    <input
                      type="radio"
                      name="new_loan_doc_cat"
                      value={cat.value}
                      checked={newLoanDocCat === cat.value}
                      onChange={() => setNewLoanDocCat(cat.value)}
                      className="visually-hidden"
                    />
                    <span>{cat.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            {newLoanScans.length > 0 && (
              <div className="space-y-1.5 pt-1">
                {newLoanScans.map((sc) => (
                  <div
                    key={sc.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 text-xs"
                  >
                    <span className="truncate font-medium">
                      {sc.title}{' '}
                      <span className="text-slate-400">
                        ({formatCategoryLabel(sc.doc_category)} • {formatFileSize(sc.size_bytes)})
                      </span>
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${sc.title}`}
                      onClick={() => setNewLoanScans((prev) => prev.filter((p) => p.id !== sc.id))}
                      className="text-slate-400 hover:text-red-600"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

            </div>
          </details>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setLoanModalOpen(false)}
              className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                submitting ||
                data.clients.length === 0 ||
                Boolean(modalEligibility && !modalEligibility.eligible && !loanPolicyOverride)
              }
              className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold"
            >
              {submitting
                ? 'Disbursing...'
                : loanPolicyOverride && modalEligibility && !modalEligibility.eligible
                ? `Override & Disburse ${loanPrincipal ? formatMoney(Number(loanPrincipal), currency) : ''}`
                : `Disburse Loan ${loanPrincipal ? formatMoney(Number(loanPrincipal), currency) : ''}`}
            </button>
          </div>
        </form>
              </div>
            </section>
          )}

          {/* ==================== TAB 1: DASHBOARD ==================== */}
          {!loanModalOpen && activeTab === 'dashboard' && (
            <Home
              data={data}
              currency={currency}
              loansMap={loansMap}
              onCollect={openPaymentModal}
              onSnooze={(rem) => handleReminderAction(rem, 'SNOOZE')}
              onNewLoan={() => openNewLoanModal()}
              onOpenClient={(id) => {
                setActiveTab('clients');
                loadClientDetail(id);
              }}
              onViewAllClients={() => handleNavSelect('clients')}
              onOpenReminders={() => handleNavSelect('reminders')}
              onOpenEligibility={() => handleNavSelect('eligibility')}
            />
          )}

          {/* ==================== TAB 1B: PRE-DISBURSEMENT ELIGIBILITY & PAN CIBIL API ==================== */}
          {!loanModalOpen && activeTab === 'eligibility' && (
            <EligibilityCheckerView
              data={data}
              currency={currency}
              onRefresh={refreshData}
              pushToast={pushToast}
              onProceedToDisburse={(prefill) => openNewLoanModal(prefill.clientId, prefill)}
              onQuickCreateClientWithPan={(pan, name) => {
                openClientPage(null, { pan, name });
              }}
            />
          )}

          {!loanModalOpen && clientPageOpen && activeTab === 'clients' && (
            <section className="w-full min-w-0 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-emerald-600 dark:text-emerald-400">Client workspace</p>
                  <h2 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
                    {editingClient ? 'Edit client' : 'Add new client'}
                  </h2>
                  <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    Keep borrower contact and verification details together.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => { setClientPageOpen(false); setEditingClient(null); setPrefillNewClientPan(null); }}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <ArrowLeft className="h-4 w-4" /> Back to Clients
                </button>
              </div>
              <div className="w-full rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-7 lg:p-8">
                <div className="mb-6 border-b border-slate-200 pb-4 dark:border-slate-800">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    {editingClient ? `Client details · ${editingClient.code}` : 'Borrower details'}
                  </h3>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Required fields are marked with an asterisk. PAN is used for the CIBIL lookup when provided.
                  </p>
                </div>
                <ClientEditorForm
                  editingClient={editingClient}
                  prefill={prefillNewClientPan}
                  submitting={submitting}
                  onSubmit={handleSaveClient}
                  onCancel={() => { setClientPageOpen(false); setEditingClient(null); setPrefillNewClientPan(null); }}
                />
              </div>
            </section>
          )}

          {/* ==================== TAB 2: CLIENTS & CLIENT LEDGER ==================== */}
          {!loanModalOpen && !clientPageOpen && activeTab === 'clients' && !selectedClientId && (
            <section aria-label="Clients" className="w-full space-y-6 text-slate-900 dark:text-slate-100">
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                {[
                  { label: 'Total clients', value: data.clients.length.toLocaleString(), icon: Users, alert: false },
                  { label: 'Active clients', value: data.clients.filter((c) => c.active_loans_count > 0).length.toLocaleString(), icon: CheckCircle2, alert: false },
                  { label: 'Payments due', value: data.clients.filter((c) => c.has_overdue).length.toLocaleString(), icon: Clock, alert: data.clients.some((c) => c.has_overdue) },
                  { label: 'Total outstanding', value: formatMoney(data.clients.reduce((sum, c) => sum + c.total_outstanding, 0), currency), icon: Wallet, alert: false },
                ].map((item) => (
                  <div key={item.label} className="lf-card lf-card-lift min-w-0 p-5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs text-slate-500 dark:text-slate-400">{item.label}</span>
                      <span aria-hidden className="lf-chip">
                        <item.icon className="h-4 w-4" />
                      </span>
                    </div>
                    <div className={`lf-stat-value ${item.alert ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-white'}`}>
                      {item.value}
                    </div>
                  </div>
                ))}
              </div>

              {/* Toolbar */}
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
                <div className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
                  <input
                    type="search"
                    value={clientSearch}
                    onChange={(e) => setClientSearch(e.target.value)}
                    placeholder="Search name, phone or client ID"
                    aria-label="Search clients by name, phone, or client ID"
                    className="h-10 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-800 dark:bg-slate-900"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div role="group" aria-label="Filter clients" className="flex gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                    {(['ALL', 'OVERDUE', 'ACTIVE', 'SETTLED'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setClientFilter(f)}
                        aria-pressed={clientFilter === f}
                        className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                          clientFilter === f
                            ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                            : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                        }`}
                      >
                        {f === 'ALL' ? 'All' : f === 'OVERDUE' ? 'Overdue / due' : f === 'ACTIVE' ? 'Active' : 'Settled'}
                      </button>
                    ))}
                  </div>
                  <select
                    aria-label="Sort clients"
                    value={clientSort}
                    onChange={(e) => setClientSort(e.target.value as typeof clientSort)}
                    className="h-10 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <option value="NAME_ASC">Name A–Z</option>
                    <option value="OUTSTANDING_DESC">Highest balance</option>
                    <option value="NEWEST">Recently joined</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => openClientPage()}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
                  >
                    <Plus className="h-4 w-4" aria-hidden /> New client
                  </button>
                </div>
              </div>

              {data.clients.length === 0 ? (
                <EmptyState
                  title="No clients yet"
                  hint="Add your first client to start lending."
                  actionLabel="Add first client"
                  onAction={() => {
                    openClientPage();
                  }}
                />
              ) : filteredClients.length === 0 ? (
                <EmptyState title="No clients match your search" hint="Try a different name or filter." />
              ) : (
                <div className="lf-card overflow-x-auto">
                  <table className="w-full text-sm">
                    <caption className="sr-only">Client outstanding balances</caption>
                    <thead className="border-b border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-800/40">
                      <tr className="text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                        <th scope="col" className="px-4 py-2.5 font-medium">Client</th>
                        <th scope="col" className="hidden px-4 py-2.5 font-medium md:table-cell">Loans</th>
                        <th scope="col" className="hidden px-4 py-2.5 text-right font-medium lg:table-cell">Principal</th>
                        <th scope="col" className="hidden px-4 py-2.5 text-right font-medium lg:table-cell">Unpaid interest</th>
                        <th scope="col" className="px-4 py-2.5 text-right font-medium">Outstanding</th>
                        <th scope="col" className="hidden px-4 py-2.5 text-right font-medium xl:table-cell">Interest earned</th>
                        <th scope="col" className="px-4 py-2.5 text-right font-medium"><span className="sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredClients.map((c) => (
                        <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-white/[0.03]">
                          <td className="min-w-[18rem] px-4 py-3">
                            <div className="flex items-center gap-3">
                              <span className="lf-avatar">
                                {c.full_name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase() || 'CL'}
                                {/* Status dot: overdue / active / settled */}
                                <span
                                  aria-hidden
                                  className={`absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-slate-900 ${
                                    c.has_overdue ? 'bg-red-500' : c.active_loans_count > 0 ? 'bg-slate-950 dark:bg-white' : 'bg-slate-300 dark:bg-slate-600'
                                  }`}
                                />
                              </span>
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => loadClientDetail(c.id)}
                                    className="rounded text-left font-medium text-slate-900 hover:text-emerald-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:text-white dark:hover:text-emerald-400"
                                  >
                                    {c.full_name}
                                  </button>
                                  {c.has_overdue && (
                                    <span className="shrink-0 rounded bg-red-50 px-1.5 py-0.5 text-[11px] font-medium leading-none text-red-700 dark:bg-red-950/50 dark:text-red-300">Due</span>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                                  {c.cibil_score >= 300 ? (
                                    <span className={`rounded border px-1.5 py-0.5 text-[11px] font-medium leading-none tabular-nums ${getCibilBandBadgeClass(c.cibil_band)}`}>
                                      CIBIL {c.cibil_score}
                                    </span>
                                  ) : (
                                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium leading-none text-slate-500 dark:bg-slate-800 dark:text-slate-400">No CIBIL</span>
                                  )}
                                  <span className="whitespace-nowrap">
                                    {c.code} · {c.phone}
                                    {c.pan_number ? ` · PAN ${c.pan_number}` : ''}
                                  </span>
                                </div>
                                <div className="truncate text-xs tabular-nums text-slate-500 lg:hidden dark:text-slate-400">
                                  Principal {formatMoney(c.principal_outstanding, currency)} · Interest {formatMoney(c.unpaid_interest, currency)}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="hidden whitespace-nowrap px-4 py-3 md:table-cell">
                            <div className="font-medium">{c.active_loans_count} active</div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">Next due {formatPlainDate(c.next_due_date)}</div>
                          </td>
                          <td className="hidden whitespace-nowrap px-4 py-3 text-right lg:table-cell">
                            <div className="font-medium tabular-nums">{formatMoney(c.principal_outstanding, currency)}</div>
                            <div className="text-xs tabular-nums text-slate-500 dark:text-slate-400">
                              Sec {formatMoney(c.secured_principal_outstanding, currency)} · Unsec {formatMoney(c.unsecured_principal_outstanding, currency)}
                            </div>
                          </td>
                          <td className={`hidden whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums lg:table-cell ${c.unpaid_interest > 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400'}`}>
                            {formatMoney(c.unpaid_interest, currency)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-slate-900 dark:text-white">
                            {formatMoney(c.total_outstanding, currency)}
                          </td>
                          <td className="hidden whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums text-emerald-700 xl:table-cell dark:text-emerald-400">
                            {formatMoney(c.total_interest_paid, currency)}
                          </td>
                          <td className="whitespace-nowrap py-3 pl-2 pr-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => loadClientDetail(c.id)}
                                className="hidden h-8 items-center rounded-lg border border-emerald-600 px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 sm:inline-flex dark:text-emerald-400 dark:hover:bg-emerald-950/50"
                              >
                                Open ledger
                              </button>
                              <button
                                type="button"
                                onClick={() => openNewLoanModal(c.id)}
                                aria-label={`New loan for ${c.full_name}`}
                                title="New loan"
                                className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                              >
                                <Plus className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => openClientPage(c)}
                                aria-label={`Edit ${c.full_name}`}
                                title="Edit client"
                                className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                              >
                                <Edit3 className="h-4 w-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* ==================== CLIENT DETAIL & FULL CHRONOLOGICAL LEDGER ==================== */}
          {!loanModalOpen && !clientPageOpen && activeTab === 'clients' && selectedClientId && (
            <section className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedClientId(null);
                    setClientLedgerData(null);
                  }}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                >
                  <ArrowLeft className="w-4 h-4" /> All clients
                </button>

                {clientLedgerData && (
                  <div className="flex flex-wrap items-center gap-2">
                    {/* Exports grouped into one quiet segmented control */}
                    <div role="group" aria-label="Statement exports" className="inline-flex overflow-hidden rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 divide-x divide-slate-200 dark:border-white/10 dark:bg-slate-900 dark:text-slate-300 dark:divide-white/10">
                    <button
                      type="button"
                      onClick={() =>
                        generateClientLedgerPdf(
                          clientLedgerData.client,
                          clientLedgerData.loans,
                          clientLedgerData.ledger,
                          data.settings,
                          'download'
                        )
                      }
                      title="Download statement PDF"
                      className="inline-flex items-center gap-1.5 px-3 py-2 hover:bg-slate-50 hover:text-slate-900 dark:hover:bg-white/5 dark:hover:text-white"
                    >
                      <FileText className="w-4 h-4" /> PDF
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        generateClientLedgerPdf(
                          clientLedgerData.client,
                          clientLedgerData.loans,
                          clientLedgerData.ledger,
                          data.settings,
                          'share'
                        )
                      }
                      title="Share statement"
                      className="inline-flex items-center gap-1.5 px-3 py-2 hover:bg-slate-50 hover:text-slate-900 dark:hover:bg-white/5 dark:hover:text-white"
                    >
                      <Share2 className="w-4 h-4" /> Share
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        exportClientLedgerToExcel(clientLedgerData.client, clientLedgerData.ledger);
                        pushToast('Downloaded Client Ledger Excel (.xlsx)!');
                      }}
                      title="Download ledger Excel"
                      className="inline-flex items-center gap-1.5 px-3 py-2 hover:bg-slate-50 hover:text-slate-900 dark:hover:bg-white/5 dark:hover:text-white"
                    >
                      <FileSpreadsheet className="w-4 h-4" /> Excel
                    </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => openNewLoanModal(clientLedgerData.client.id)}
                      className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-black text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-4 h-4" /> Lend loan
                    </button>
                  </div>
                )}
              </div>

              {ledgerLoading || !clientLedgerData ? (
                <div className="lf-card space-y-3 p-5">
                  <div aria-hidden className="lf-skeleton h-6 w-1/3" />
                  <div aria-hidden className="lf-skeleton h-4 w-2/3" />
                  <div aria-hidden className="lf-skeleton h-24" />
                  <p className="text-center text-sm text-slate-500">Loading client ledger...</p>
                </div>
              ) : (
                <>
                  {/* Client profile: identity, contact details and credit bureau snapshot */}
                  {(() => {
                    const c = clientLedgerData.client;
                    const activeLoans = clientLedgerData.loans.filter((l) => l.status === 'ACTIVE');
                    const initials = c.full_name
                      .split(/\s+/)
                      .filter(Boolean)
                      .slice(0, 2)
                      .map((w) => w[0]!.toUpperCase())
                      .join('');
                    const bureau = c.cibil_report;
                    const metaItem = 'inline-flex min-w-0 items-center gap-1.5';
                    const balances = [
                      {
                        label: 'Total receivable',
                        value: activeLoans.reduce((s, l) => s + l.total_outstanding, 0),
                        hint: `${activeLoans.length} active loan${activeLoans.length === 1 ? '' : 's'}`,
                        icon: Wallet,
                        primary: true,
                      },
                      {
                        label: 'Principal outstanding',
                        value: activeLoans.reduce((s, l) => s + l.principal_outstanding, 0),
                        hint: `${clientLedgerData.loans.length} loan${clientLedgerData.loans.length === 1 ? '' : 's'} in total`,
                        icon: Landmark,
                        primary: false,
                      },
                      {
                        label: 'Unpaid interest',
                        value: activeLoans.reduce((s, l) => s + l.accrued_interest_unpaid, 0),
                        hint: 'Accrued up to today',
                        icon: Clock,
                        primary: false,
                      },
                      {
                        label: 'Interest received',
                        value: clientLedgerData.loans.reduce((s, l) => s + l.total_interest_paid, 0),
                        hint: 'Lifetime, all loans',
                        icon: TrendingUp,
                        primary: false,
                      },
                    ];
                    return (
                      <>
                        <div className="lf-card p-5 sm:p-6">
                          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                            <div aria-hidden className="lf-avatar h-14 w-14 text-lg ring-4 ring-[#FFBB00]/25">
                              {initials || '?'}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h2 className="truncate text-xl font-semibold tracking-tight sm:text-2xl">{c.full_name}</h2>
                                <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-500 dark:bg-white/5 dark:text-slate-400">
                                  {c.code}
                                </span>
                                {c.cibil_score >= 300 ? (
                                  <span
                                    className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${getCibilBandBadgeClass(c.cibil_band)}`}
                                  >
                                    CIBIL {c.cibil_score} · {c.cibil_band}
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleNavSelect('eligibility')}
                                    className="rounded-full border border-dashed border-slate-300 px-2 py-0.5 text-xs font-medium text-slate-600 hover:border-[#FFBB00] hover:text-slate-900 dark:border-white/20 dark:text-slate-300 dark:hover:text-white"
                                  >
                                    Check CIBIL →
                                  </button>
                                )}
                              </div>
                              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-slate-500 dark:text-slate-400">
                                {c.phone && (
                                  <a href={`tel:${c.phone.replace(/\s+/g, '')}`} className={`${metaItem} hover:text-slate-900 dark:hover:text-white`}>
                                    <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden /> {c.phone}
                                  </a>
                                )}
                                {c.email && (
                                  <span className={metaItem}>
                                    <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden /> <span className="truncate">{c.email}</span>
                                  </span>
                                )}
                                {c.pan_number && (
                                  <span className={metaItem}>
                                    <CreditCard className="h-3.5 w-3.5 shrink-0" aria-hidden />
                                    <span className="font-mono text-xs">{c.pan_number}</span>
                                  </span>
                                )}
                                {(c.address || c.id_proof_ref) && (
                                  <span className={metaItem}>
                                    <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden />
                                    <span className="truncate">
                                      {[c.address, c.id_proof_ref].filter(Boolean).join(' · ')}
                                    </span>
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          {bureau && (
                            <div className="mt-5 border-t border-slate-100 pt-4 dark:border-white/10">
                              <div className="mb-3 text-[11px] font-medium uppercase tracking-wider text-slate-400">
                                Credit bureau snapshot
                              </div>
                              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
                                <div>
                                  <dt className="text-xs text-slate-500 dark:text-slate-400">Bureau loans</dt>
                                  <dd className="mt-0.5 text-sm font-semibold tabular-nums">
                                    {bureau.total_loans_count}
                                    <span className="ml-1 font-normal text-slate-500 dark:text-slate-400">
                                      ({bureau.active_accounts} active · {bureau.closed_accounts} closed)
                                    </span>
                                  </dd>
                                </div>
                                <div>
                                  <dt className="text-xs text-slate-500 dark:text-slate-400">Total sanctioned</dt>
                                  <dd className="mt-0.5 text-sm font-semibold tabular-nums">
                                    {formatMoney(bureau.total_sanctioned_amount, currency)}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="text-xs text-slate-500 dark:text-slate-400">On-time payments</dt>
                                  <dd className="mt-0.5 text-sm font-semibold tabular-nums">
                                    {bureau.on_time_payment_pct}%
                                    <span
                                      className={`ml-1 font-normal ${
                                        bureau.total_late_payments_count > 0 ? 'text-amber-800 dark:text-amber-400' : 'text-slate-500 dark:text-slate-400'
                                      }`}
                                    >
                                      ({bureau.total_late_payments_count} late)
                                    </span>
                                  </dd>
                                </div>
                                <div>
                                  <dt className="text-xs text-slate-500 dark:text-slate-400">Enquiries (6 months)</dt>
                                  <dd className="mt-0.5 text-sm font-semibold tabular-nums">
                                    {bureau.enquiries_last_6m}
                                    <span className="ml-1 font-normal text-slate-500 dark:text-slate-400">
                                      of {bureau.total_enquiries_count} total
                                    </span>
                                  </dd>
                                </div>
                              </dl>
                            </div>
                          )}
                        </div>

                        {/* Balances: four calm tiles, the receivable one marked with the brand yellow */}
                        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
                          {balances.map((b) => (
                            <div
                              key={b.label}
                              className={`lf-card relative min-w-0 overflow-hidden p-4 sm:p-5 ${
                                b.primary ? 'before:absolute before:inset-x-0 before:top-0 before:h-1 before:bg-[#FFBB00]' : ''
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className="text-xs text-slate-500 dark:text-slate-400">{b.label}</span>
                                <span aria-hidden className="lf-chip h-7 w-7">
                                  <b.icon className="h-3.5 w-3.5" />
                                </span>
                              </div>
                              <div className="lf-stat-value text-slate-900 dark:text-white">{formatMoney(b.value, currency)}</div>
                              <div className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">{b.hint}</div>
                            </div>
                          ))}
                        </div>
                      </>
                    );
                  })()}

                  {clientLedgerData.loans.length > 0 ? (
                    <h3 className="pt-1 text-sm font-semibold text-slate-900 dark:text-white">
                      Loans <span className="font-normal text-slate-400">({clientLedgerData.loans.length})</span>
                    </h3>
                  ) : (
                    <EmptyState
                      title="No loans for this client yet"
                      hint="Lend the first loan and it will appear here with its full ledger."
                      actionLabel="Lend loan"
                      onAction={() => openNewLoanModal(clientLedgerData.client.id)}
                    />
                  )}

                  {/* Client's Loans Cards */}
                  <div className="grid grid-cols-1 gap-3">
                    {clientLedgerData.loans.map((loan) => (
                      <div
                        key={loan.id}
                        className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3 sm:p-4 shadow-sm flex flex-col justify-between gap-3 transition-colors hover:border-slate-300 dark:hover:border-slate-700"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono font-bold text-sm">{loan.loan_code}</span>
                              {renderLoanBadge(loan)}
                              {renderSecurityBadge(loan)}
                            </div>
                            <p className="text-xs text-slate-500 mt-1">
                              Disbursed {formatPlainDate(loan.disbursement_date)} • {loan.monthly_interest_rate}%/mo (
                              {loan.interest_type === 'REDUCING' ? 'Reducing' : 'Fixed'})
                              {loan.cibil_score_at_disbursement > 0
                                ? ` • Disb CIBIL: ${loan.cibil_score_at_disbursement}`
                                : ''}
                            </p>
                            {loan.loan_category === 'SECURED' && (loan.property_identifier || loan.collateral_value > 0) && (
                              <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium mt-0.5 flex items-center gap-1 flex-wrap">
                                <Building2 className="w-3 h-3 shrink-0" />
                                {loan.property_identifier ? `Property ID: ${loan.property_identifier}` : 'Collateral'}
                                {loan.collateral_value > 0
                                  ? ` • Valued ${formatMoney(loan.collateral_value, currency)} (Cap ${loan.ltv_limit_percent}% LTV)`
                                  : ''}
                              </p>
                            )}
                          </div>
                          <div className="text-right">
                            <div className="text-base font-extrabold">
                              {formatMoney(loan.total_outstanding, currency)}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              Prin: {formatMoney(loan.principal_outstanding, currency)}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 flex-wrap">
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => setScheduleLoan(loan)}
                              className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:underline"
                            >
                              {loan.cycles.length} Cycles
                            </button>
                            <button
                              type="button"
                              onClick={() => setDocsModalLoan(loan)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border ${
                                (loan.documents_count ?? 0) > 0
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              <Paperclip className="w-3.5 h-3.5" />
                              Scans ({loan.documents_count ?? 0})
                            </button>
                          </div>
                          {loan.status === 'ACTIVE' && (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setTopUpLoan(loan)}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                              >
                                + Top-Up
                              </button>
                              <button
                                type="button"
                                onClick={() => openPaymentModal(loan)}
                                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                              >
                                Collect Payment
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Chronological Client Ledger Table */}
                  <div className="lf-card overflow-hidden">
                    <div className="flex flex-wrap items-end justify-between gap-2 px-5 py-4 border-b border-slate-100 dark:border-white/10">
                      <div>
                        <h3 id="client-ledger-caption" className="text-sm font-semibold text-slate-900 dark:text-white">
                          Statement of account
                        </h3>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                          Disbursements, monthly interest up to today and payments, oldest first
                        </p>
                      </div>
                      {clientLedgerData.ledger.length > 0 && (
                        <span className="text-xs tabular-nums text-slate-400">
                          {clientLedgerData.ledger.length} entr{clientLedgerData.ledger.length === 1 ? 'y' : 'ies'}
                        </span>
                      )}
                    </div>
                    {clientLedgerData.ledger.length === 0 ? (
                      <div className="flex flex-col items-center px-6 py-12 text-center">
                        <span aria-hidden className="lf-chip mb-3 h-10 w-10 rounded-full">
                          <FileText className="h-5 w-5" />
                        </span>
                        <div className="text-sm font-medium text-slate-900 dark:text-white">No entries yet</div>
                        <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          The statement fills in automatically once a loan is disbursed.
                        </div>
                      </div>
                    ) : (
                    <div tabIndex={0} role="region" aria-labelledby="client-ledger-caption" className="table-wrapper">
                      <table
                        className="lf-table client-ledger-table"
                        style={
                          {
                            '--label-2': '"Loan"',
                            '--label-3': '"Particulars"',
                            '--label-4': '"Debit (+)"',
                            '--label-5': '"Credit (-)"',
                            '--label-6': '"Running Balance"',
                          } as React.CSSProperties
                        }
                      >
                        <thead>
                          <tr>
                            <th>Date</th>
                            <th>Loan</th>
                            <th>Particulars</th>
                            <th>Debit (+)</th>
                            <th>Credit (-)</th>
                            <th>Running Balance</th>
                          </tr>
                        </thead>
                        <tbody>
                          {clientLedgerData.ledger.map((entry) => (
                            <tr key={entry.id}>
                              <th className="whitespace-nowrap text-xs">{formatPlainDate(entry.date)}</th>
                              <td className="font-mono text-xs">{entry.loan_code}</td>
                              <td>
                                <div className="text-sm font-medium">{entry.particulars}</div>
                                {entry.receipt_no !== '—' && (
                                  <div className="text-[11px] text-slate-500 font-mono">
                                    {entry.receipt_no} • {entry.payment_mode}
                                  </div>
                                )}
                              </td>
                              <td className="font-semibold text-amber-700 dark:text-amber-400">
                                {entry.debit > 0 ? formatMoney(entry.debit, currency) : '—'}
                              </td>
                              <td className="font-semibold text-emerald-700 dark:text-emerald-400">
                                {entry.credit > 0 ? formatMoney(entry.credit, currency) : '—'}
                              </td>
                              <td>
                                <div className="font-extrabold">{formatMoney(entry.running_total, currency)}</div>
                                <div className="text-[11px] text-slate-500">
                                  P: {formatMoney(entry.running_principal, currency)} | I:{' '}
                                  {formatMoney(Math.max(0, entry.running_interest), currency)}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    )}
                  </div>
                </>
              )}
            </section>
          )}

          {/* ==================== TAB 3: LOANS REGISTER ==================== */}
          {!loanModalOpen && activeTab === 'loans' && (
            <section aria-label="Loans" className="w-full space-y-6">
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                {[
                  { label: 'Active loans', value: kpis.active_loans_count.toLocaleString(), hint: `${data.loans.length} in total`, icon: Wallet, alert: false },
                  { label: 'Principal outstanding', value: formatMoney(kpis.total_principal_outstanding, currency), hint: `Secured ${formatMoney(kpis.secured_principal_outstanding, currency)}`, icon: Landmark, alert: false },
                  { label: 'Overdue / due today', value: (kpis.overdue_count + kpis.due_today_count).toLocaleString(), hint: `${kpis.overdue_count} overdue · ${kpis.due_today_count} today`, icon: Clock, alert: kpis.overdue_count + kpis.due_today_count > 0 },
                  { label: 'Interest this month', value: formatMoney(kpis.monthly_expected_interest_run_rate, currency), hint: 'Expected from active loans', icon: TrendingUp, alert: false },
                ].map((item) => (
                  <div key={item.label} className="lf-card lf-card-lift min-w-0 p-5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs text-slate-500 dark:text-slate-400">{item.label}</span>
                      <span aria-hidden className="lf-chip">
                        <item.icon className="h-4 w-4" />
                      </span>
                    </div>
                    <div className={`lf-stat-value ${item.alert ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-white'}`}>
                      {item.value}
                    </div>
                    <div className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">{item.hint}</div>
                  </div>
                ))}
              </div>

              {/* Toolbar */}
              <div className="flex flex-col gap-3 xl:flex-row xl:items-center">
                <div className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
                  <input
                    type="search"
                    value={loanSearch}
                    onChange={(e) => setLoanSearch(e.target.value)}
                    placeholder="Search client, loan code or property"
                    aria-label="Search loans"
                    className="h-10 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-800 dark:bg-slate-900"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <div role="group" aria-label="Filter loans" className="flex min-w-0 flex-1 gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                    {(
                      [
                        ['ALL', 'All'],
                        ['ACTIVE', 'Active'],
                        ['OVERDUE', 'Overdue'],
                        ['DUE_SOON', 'Due soon'],
                        ['SECURED', 'Secured'],
                        ['UNSECURED', 'Unsecured'],
                        ['CLOSED', 'Closed'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setLoanFilter(key)}
                        aria-pressed={loanFilter === key}
                        className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                          loanFilter === key
                            ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                            : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => openNewLoanModal()}
                    className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
                  >
                    <Plus className="h-4 w-4" aria-hidden /> New loan
                  </button>
                </div>
              </div>

              {data.loans.length === 0 ? (
                <EmptyState
                  title="No loans yet"
                  hint="Create a loan to start tracking monthly interest."
                  actionLabel="New loan"
                  onAction={() => openNewLoanModal()}
                />
              ) : filteredLoans.length === 0 ? (
                <EmptyState title="No loans match your search" hint="Try a different name or filter." />
              ) : (
                <LoansList
                  loans={filteredLoans}
                  currency={currency}
                  onCollect={openPaymentModal}
                  onSchedule={setScheduleLoan}
                  onDocs={setDocsModalLoan}
                  onTopUp={setTopUpLoan}
                  onOpenClient={(id) => {
                    setActiveTab('clients');
                    loadClientDetail(id);
                  }}
                />
              )}
            </section>
          )}

          {/* ==================== TAB 4: IN-APP REMINDERS & NOTIFICATIONS ==================== */}
          {!loanModalOpen && activeTab === 'reminders' && (
            <section className="space-y-4">
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-bold">In-App Reminders &amp; Due Notifications</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Automatic alerts for overdue monthly interest, payments due today, and upcoming cycles
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await triggerDeviceReminders(data.reminders);
                      pushToast(res.message, res.dispatched > 0 ? 'success' : 'info');
                    }}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Bell className="w-4 h-4" /> Trigger Device Alert
                  </button>
                  {data.reminders.some((r) => r.log_status === 'UNREAD') && (
                    <button
                      type="button"
                      onClick={async () => {
                        await api.reminderAction({
                          action: 'MARK_ALL_READ',
                          keys: data.reminders.map((r) => r.reminder_key),
                        });
                        pushToast('All notifications marked as read');
                        refreshData();
                      }}
                      className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                    >
                      Mark All Read
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {(
                  [
                    ['ALL', `All (${data.reminders.length})`],
                    ['OVERDUE', `Overdue (${kpis.overdue_count})`],
                    ['DUE_TODAY', `Due Today (${kpis.due_today_count})`],
                    ['UPCOMING', `Upcoming (${kpis.upcoming_count})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setReminderFilter(key)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap ${
                      reminderFilter === key
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                        : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="space-y-3">
                {filteredReminders.length === 0 ? (
                  <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-10 text-center text-sm text-slate-500">
                    No reminders in this category!
                  </div>
                ) : (
                  filteredReminders.map((rem) => {
                    const loan = loansMap.get(rem.loan_id);
                    return (
                      <div
                        key={rem.reminder_key}
                        className={`bg-white dark:bg-slate-900 rounded-2xl border p-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                          rem.log_status === 'UNREAD'
                            ? 'border-l-4 border-l-emerald-600 border-slate-200 dark:border-slate-800'
                            : 'border-slate-200 dark:border-slate-800 opacity-80'
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-bold uppercase ${
                                rem.category === 'OVERDUE'
                                  ? 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300'
                                  : rem.category === 'DUE_TODAY'
                                  ? 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300'
                                  : 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300'
                              }`}
                            >
                              {rem.category.replace('_', ' ')}
                            </span>
                            <h3 className="font-bold text-sm">{rem.title}</h3>
                            {rem.log_status === 'SNOOZED' && (
                              <span className="text-[11px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                                Snoozed until {formatPlainDate(rem.snoozed_until)}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-400">{rem.message}</p>
                          <p className="text-xs text-slate-500">
                            Client Phone: <span className="font-medium">{rem.client_phone}</span> • Principal Out:{' '}
                            {formatMoney(rem.principal_outstanding, currency)}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 flex-wrap sm:justify-end shrink-0">
                          {loan && (
                            <button
                              type="button"
                              onClick={() => openPaymentModal(loan)}
                              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                            >
                              Collect {formatMoney(rem.amount_due, currency)}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleReminderAction(rem, 'SNOOZE')}
                            className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            Snooze 3d
                          </button>
                          {rem.log_status === 'UNREAD' && (
                            <button
                              type="button"
                              onClick={() => handleReminderAction(rem, 'READ')}
                              className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              Mark Read
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          )}

          {/* ==================== TAB 5: RECEIPTS, EXCEL EXPORT, ANDROID & SETTINGS ==================== */}
          {!loanModalOpen && activeTab === 'settings' && (
            <MoreView
              data={data}
              currency={currency}
              loansMap={loansMap}
              receiptSearch={receiptSearch}
              onReceiptSearch={setReceiptSearch}
              filteredTransactions={filteredTransactions}
              submitting={submitting}
              onSaveSettings={handleSaveSettings}
              onOpenEligibility={() => setActiveTab('eligibility')}
              onRefresh={refreshData}
              onConfirmReset={setConfirmResetMode}
              pushToast={pushToast}
              username={username}
              onLogout={onLogout}
            />
          )}
        </main>
      </div>

      {/* Mobile / Android Bottom Tab Bar */}
      <nav
        aria-label="Mobile bottom navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-t border-slate-200 dark:border-slate-800 grid grid-cols-4 pb-safe"
      >
        {navItems.map((item) => {
          const active = navActive === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavSelect(item.id)}
              className={`relative flex flex-col items-center justify-center py-2.5 gap-1 text-[10px] sm:text-[11px] font-semibold ${
                active ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {item.icon}
              <span>{item.shortLabel}</span>
              {item.badge !== undefined && (
                <span className="absolute top-1.5 right-1/4 min-w-[1rem] h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* ==================== MODAL 1: ADD / EDIT CLIENT ==================== */}
      <ModalDialog
        open={clientModalOpen}
        onClose={() => {
          setClientModalOpen(false);
          setEditingClient(null);
          setPrefillNewClientPan(null);
        }}
        title={editingClient ? `Edit Client (${editingClient.code})` : 'Add New Borrower / Client'}
        subtitle="Track all loans, PAN CIBIL credit score, monthly interest dues, and outstanding balances."
      >
        <form onSubmit={handleSaveClient} method="POST" action="/api/clients">
          <div className="lf-field">
            <label htmlFor="client-name" className="lf-label">
              Client Full Name *
            </label>
            <input
              id="client-name"
              name="full_name"
              type="text"
              required
              autoFocus
              autoComplete="name"
              defaultValue={editingClient?.full_name || prefillNewClientPan?.name || ''}
              className="lf-input"
            />
            <div className="lf-error-msg">Please enter the client&apos;s full name.</div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="lf-field">
              <label htmlFor="client-phone" className="lf-label">
                Mobile / Phone Number *
              </label>
              <input
                id="client-phone"
                name="phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                required
                defaultValue={editingClient?.phone || ''}
                className="lf-input"
              />
              <div className="lf-error-msg">Phone number is required.</div>
            </div>

            <div className="lf-field">
              <label htmlFor="client-pan" className="lf-label">
                PAN Number (for CIBIL Score API)
              </label>
              <input
                id="client-pan"
                name="pan_number"
                type="text"
                maxLength={10}
                pattern="^[A-Za-z]{5}[0-9]{4}[A-Za-z]{1}$"
                defaultValue={editingClient?.pan_number || prefillNewClientPan?.pan || ''}
                placeholder="ABCPS4412K"
                autoCorrect="off"
                autoCapitalize="characters"
                spellCheck={false}
                className="lf-input font-mono uppercase"
              />
              <div className="lf-error-msg">Enter a valid 10-character Indian PAN (e.g. ABCPS4412K).</div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="lf-field">
              <label htmlFor="client-email" className="lf-label">
                Email (Optional)
              </label>
              <input
                id="client-email"
                name="email"
                type="email"
                autoComplete="email"
                defaultValue={editingClient?.email || ''}
                className="lf-input"
              />
              <div className="lf-error-msg">Please enter a valid email address.</div>
            </div>

            <div className="lf-field">
              <label htmlFor="client-idref" className="lf-label">
                Other KYC / Reference (Aadhaar, Guarantor)
              </label>
              <input
                id="client-idref"
                name="id_proof_ref"
                type="text"
                defaultValue={editingClient?.id_proof_ref || ''}
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                className="lf-input"
              />
            </div>
          </div>

          <div className="lf-field">
            <label htmlFor="client-address" className="lf-label">
              Address
            </label>
            <textarea
              id="client-address"
              name="address"
              rows={2}
              autoComplete="street-address"
              defaultValue={editingClient?.address || ''}
              className="lf-input"
            />
          </div>

          <div className="lf-field">
            <label htmlFor="client-notes" className="lf-label">
              Lender Notes
            </label>
            <textarea
              id="client-notes"
              name="notes"
              rows={2}
              defaultValue={editingClient?.notes || ''}
              className="lf-input"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setClientModalOpen(false)}
              className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold"
            >
              {submitting ? 'Saving...' : editingClient ? 'Save Client Changes' : 'Save Client'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* New loan is now a full page (rendered inside <main>), not a modal. */}

      {/* ==================== MODAL 3: RECORD PAYMENT / COLLECTION ==================== */}
      <ModalDialog
        open={Boolean(paymentLoan)}
        onClose={() => setPaymentLoan(null)}
        title={paymentLoan ? `Collect Payment — ${paymentLoan.loan_code}` : 'Collect Payment'}
        subtitle={
          paymentLoan
            ? `${paymentLoan.client_name} • Principal Out: ${formatMoney(paymentLoan.principal_outstanding, currency)} • Unpaid Interest: ${formatMoney(paymentLoan.accrued_interest_unpaid, currency)}`
            : undefined
        }
      >
        {paymentLoan && (
          <form onSubmit={handleRecordPayment} method="POST">
            {/* Quick Preset Fillers */}
            <div className="flex flex-wrap gap-2 mb-4">
              <button
                type="button"
                onClick={() => {
                  const dueInt =
                    paymentLoan.accrued_interest_unpaid > 0
                      ? paymentLoan.accrued_interest_unpaid
                      : paymentLoan.next_due_amount;
                  setPayInterest(String(dueInt));
                  setPayPrincipal('0');
                }}
                className="px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 text-xs font-semibold border border-emerald-200 dark:border-emerald-800"
              >
                Interest Only (
                {formatMoney(
                  paymentLoan.accrued_interest_unpaid > 0
                    ? paymentLoan.accrued_interest_unpaid
                    : paymentLoan.next_due_amount,
                  currency
                )}
                )
              </button>
              <button
                type="button"
                onClick={() => {
                  setPayInterest(String(paymentLoan.accrued_interest_unpaid));
                  setPayPrincipal(String(paymentLoan.principal_outstanding));
                }}
                className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-semibold border border-slate-200 dark:border-slate-700"
              >
                Full Settlement ({formatMoney(paymentLoan.total_outstanding, currency)})
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="lf-field">
                <label htmlFor="pay-int" className="lf-label">
                  Interest Received ({currency})
                </label>
                <input
                  id="pay-int"
                  name="interest_component"
                  type="text"
                  inputMode="decimal"
                  pattern="^[0-9]+(\.[0-9]{1,2})?$"
                  required
                  autoFocus
                  value={payInterest}
                  onChange={(e) => setPayInterest(e.target.value)}
                  className="lf-input font-bold"
                />
              </div>

              <div className="lf-field">
                <label htmlFor="pay-prin" className="lf-label">
                  Principal Repaid ({currency})
                </label>
                <input
                  id="pay-prin"
                  name="principal_component"
                  type="text"
                  inputMode="decimal"
                  pattern="^[0-9]+(\.[0-9]{1,2})?$"
                  required
                  value={payPrincipal}
                  onChange={(e) => setPayPrincipal(e.target.value)}
                  className="lf-input font-bold"
                />
              </div>
            </div>

            {/* Live Allocation Summary */}
            <div className="mb-4 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 flex items-center justify-between text-xs">
              <div>
                <div className="text-slate-500">Total Payment Amount</div>
                <div className="text-base font-extrabold text-emerald-700 dark:text-emerald-400">
                  {formatMoney(Number(payInterest || 0) + Number(payPrincipal || 0), currency)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-slate-500">Principal Remaining After</div>
                <div className="text-sm font-bold">
                  {formatMoney(
                    Math.max(0, paymentLoan.principal_outstanding - Number(payPrincipal || 0)),
                    currency
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="lf-field">
                <label htmlFor="pay-date" className="lf-label">
                  Payment Date *
                </label>
                <input
                  id="pay-date"
                  name="tx_date"
                  type="date"
                  required
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  className="lf-input"
                />
              </div>

              <div className="lf-field">
                <label htmlFor="pay-ref" className="lf-label">
                  UTR /UPI / Reference #
                </label>
                <input
                  id="pay-ref"
                  name="reference_no"
                  type="text"
                  value={payRefNo}
                  onChange={(e) => setPayRefNo(e.target.value)}
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  className="lf-input"
                />
              </div>
            </div>

            <fieldset className="lf-field">
              <legend className="lf-label">Payment Mode</legend>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {PAYMENT_MODES.map((m) => (
                  <label
                    key={m.value}
                    className="flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer has-[:checked]:border-emerald-600 has-[:checked]:bg-emerald-50 dark:has-[:checked]:bg-emerald-950/60"
                  >
                    <input
                      type="radio"
                      name="payment_mode"
                      value={m.value}
                      checked={payMode === m.value}
                      onChange={() => setPayMode(m.value)}
                      className="accent-emerald-600"
                    />
                    <span>{m.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="lf-field">
              <label htmlFor="pay-notes" className="lf-label">
                Remarks / Notes
              </label>
              <input
                id="pay-notes"
                name="notes"
                type="text"
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                placeholder="e.g. Nov monthly interest received"
                className="lf-input"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPaymentLoan(null)}
                className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold"
              >
                {submitting
                  ? 'Recording...'
                  : `Record ${formatMoney(Number(payInterest || 0) + Number(payPrincipal || 0), currency)}`}
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* ==================== MODAL 4: INSTANT RECEIPT READY PROMPT ==================== */}
      <ModalDialog
        open={Boolean(lastCreatedTx)}
        onClose={() => setLastCreatedTx(null)}
        title="Payment Recorded & Receipt Generated!"
        subtitle={lastCreatedTx ? `Receipt ${lastCreatedTx.receipt_no} saved to client ledger.` : undefined}
        maxWidthClass="max-w-md"
      >
        {lastCreatedTx && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 space-y-1 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">Client:</span>
                <strong>{lastCreatedTx.client_name}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">Amount Received:</span>
                <strong className="text-emerald-700 dark:text-emerald-400">
                  {formatMoney(lastCreatedTx.total_amount, currency)}
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">Remaining Principal:</span>
                <strong>{formatMoney(lastCreatedTx.balance_principal_after, currency)}</strong>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                autoFocus
                onClick={() =>
                  generatePaymentReceiptPdf(
                    lastCreatedTx,
                    loansMap.get(lastCreatedTx.loan_id),
                    data.settings,
                    'download'
                  )
                }
                className="py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <Download className="w-4 h-4" /> Download PDF
              </button>
              <button
                type="button"
                onClick={() =>
                  generatePaymentReceiptPdf(
                    lastCreatedTx,
                    loansMap.get(lastCreatedTx.loan_id),
                    data.settings,
                    'share'
                  )
                }
                className="py-2.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <Share2 className="w-4 h-4" /> Share Receipt
              </button>
            </div>
          </div>
        )}
      </ModalDialog>

      {/* ==================== MODAL 5: TOP-UP PRINCIPAL ==================== */}
      <ModalDialog
        open={Boolean(topUpLoan)}
        onClose={() => setTopUpLoan(null)}
        title={topUpLoan ? `Top-Up Principal — ${topUpLoan.loan_code}` : 'Top-Up Principal'}
        subtitle={
          topUpLoan
            ? `Current Principal Out: ${formatMoney(topUpLoan.principal_outstanding, currency)}`
            : undefined
        }
        maxWidthClass="max-w-md"
      >
        {topUpLoan && (
          <form onSubmit={handleTopUp} method="POST">
            <div className="lf-field">
              <label htmlFor="topup-amt" className="lf-label">
                Additional Principal Disbursed ({currency}) *
              </label>
              <input
                id="topup-amt"
                name="amount"
                type="text"
                inputMode="decimal"
                pattern="^[0-9]+(\.[0-9]{1,2})?$"
                required
                autoFocus
                placeholder="e.g. 50000"
                className="lf-input font-bold"
              />
            </div>

            <div className="lf-field">
              <label htmlFor="topup-date" className="lf-label">
                Top-Up Date *
              </label>
              <input
                id="topup-date"
                name="tx_date"
                type="date"
                required
                defaultValue={data.today}
                className="lf-input"
              />
            </div>

            <fieldset className="lf-field">
              <legend className="lf-label">Mode</legend>
              <div className="grid grid-cols-2 gap-2">
                {PAYMENT_MODES.map((m) => (
                  <label
                    key={m.value}
                    className="flex items-center gap-2 py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer has-[:checked]:border-emerald-600"
                  >
                    <input
                      type="radio"
                      name="payment_mode"
                      value={m.value}
                      defaultChecked={m.value === 'BANK_TRANSFER'}
                      className="accent-emerald-600"
                    />
                    <span>{m.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="lf-field">
              <label htmlFor="topup-notes" className="lf-label">
                Notes
              </label>
              <input id="topup-notes" name="notes" type="text" className="lf-input" />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setTopUpLoan(null)}
                className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold"
              >
                Add Top-Up
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* ==================== MODAL 6: LOAN MONTHLY CYCLE SCHEDULE ==================== */}
      <ModalDialog
        open={Boolean(scheduleLoan)}
        onClose={() => setScheduleLoan(null)}
        title={scheduleLoan ? `Monthly Interest Schedule — ${scheduleLoan.loan_code}` : 'Schedule'}
        subtitle={
          scheduleLoan
            ? `${scheduleLoan.client_name} • ${scheduleLoan.monthly_interest_rate}%/mo (${scheduleLoan.interest_type})`
            : undefined
        }
        maxWidthClass="max-w-2xl"
      >
        {scheduleLoan && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2.5 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800">
                <div className="text-slate-500">Principal Out</div>
                <div className="font-bold text-sm mt-0.5">
                  {formatMoney(scheduleLoan.principal_outstanding, currency)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800">
                <div className="text-slate-500">Unpaid Accrued</div>
                <div className="font-bold text-sm text-red-600 dark:text-red-400 mt-0.5">
                  {formatMoney(scheduleLoan.accrued_interest_unpaid, currency)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800">
                <div className="text-slate-500">Interest Collected</div>
                <div className="font-bold text-sm text-emerald-600 dark:text-emerald-400 mt-0.5">
                  {formatMoney(scheduleLoan.total_interest_paid, currency)}
                </div>
              </div>
            </div>

            <div className="table-wrapper border border-slate-200 dark:border-slate-800">
              <table
                className="lf-table"
                style={
                  {
                    '--label-2': '"Due Date"',
                    '--label-3': '"Basis Principal"',
                    '--label-4': '"Interest"',
                    '--label-5': '"Unpaid"',
                    '--label-6': '"Status"',
                  } as React.CSSProperties
                }
              >
                <thead>
                  <tr>
                    <th>Cycle</th>
                    <th>Due Date</th>
                    <th>Basis Principal</th>
                    <th>Interest</th>
                    <th>Unpaid</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {scheduleLoan.cycles.map((c) => (
                    <tr key={c.cycle_no}>
                      <th>Month #{c.cycle_no}</th>
                      <td className="text-xs whitespace-nowrap">{formatPlainDate(c.due_date)}</td>
                      <td>{formatMoney(c.principal_basis, currency)}</td>
                      <td className="font-semibold">{formatMoney(c.interest_amount, currency)}</td>
                      <td className={c.unpaid_amount > 0 ? 'font-bold text-red-600' : 'text-slate-400'}>
                        {formatMoney(c.unpaid_amount, currency)}
                      </td>
                      <td>
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                            c.status === 'PAID'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                              : c.status === 'OVERDUE'
                              ? 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300'
                              : c.status === 'DUE_TODAY'
                              ? 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300'
                              : 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300'
                          }`}
                        >
                          {c.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </ModalDialog>

      {/* ==================== MODAL 7: CONFIRM CLEAR / RELOAD DATA ==================== */}
      <ModalDialog
        open={Boolean(confirmResetMode)}
        onClose={() => setConfirmResetMode(null)}
        title={
          confirmResetMode === 'CLEAR'
            ? 'Clear All Portfolio Data?'
            : 'Reload Sample Demo Portfolio?'
        }
        subtitle="Please confirm this database action."
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {confirmResetMode === 'CLEAR'
              ? 'This will remove all current clients, loans, transactions, and reminders so you can start entering your real lending book from scratch.'
              : 'This will replace current records with the 5 sample borrowers and 6 demo loans.'}
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => setConfirmResetMode(null)}
              className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={async () => {
                if (confirmResetMode === 'CLEAR') {
                  await api.clearAll();
                  pushToast('Cleared all demo data — ready for your real loans!');
                } else {
                  await api.seedDemo();
                  pushToast('Reloaded sample demo portfolio!');
                }
                setConfirmResetMode(null);
                refreshData();
              }}
              className="px-4 py-2.5 rounded-xl bg-slate-950 hover:bg-slate-800 text-white dark:bg-white dark:text-black dark:hover:bg-slate-200 text-sm font-semibold"
            >
              {confirmResetMode === 'CLEAR' ? 'Yes, Clear All Data' : 'Yes, Reload Demo Data'}
            </button>
          </div>
        </div>
      </ModalDialog>

      <LoanDocumentsModal
        loan={docsModalLoan}
        onClose={() => setDocsModalLoan(null)}
        onChanged={refreshData}
        pushToast={pushToast}
      />

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
};
