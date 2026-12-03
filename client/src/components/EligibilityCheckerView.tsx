import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, XCircle } from 'lucide-react';
import type {
  BootstrapData,
  CibilBand,
  CibilReport,
  ClientSummary,
  EligibilityEvaluation,
  LoanCategory,
  SecurityAssetType,
} from '../types';
import { SECURITY_ASSET_OPTIONS, api, formatMoney, formatPlainDate } from '../api';
import type { ToastMessage } from './ToastStack';

export interface PrefillLoanDisbursement {
  clientId?: number;
  loanCategory: LoanCategory;
  assetType: SecurityAssetType;
  propertyIdentifier: string;
  collateralValue: number;
  principal: number;
  monthlyRate: number;
  collateralNote: string;
}

interface EligibilityCheckerViewProps {
  data: BootstrapData;
  currency: string;
  onRefresh: () => Promise<void>;
  pushToast: (text: string, tone?: ToastMessage['tone']) => void;
  onProceedToDisburse: (prefill: PrefillLoanDisbursement) => void;
  onQuickCreateClientWithPan: (pan: string, name: string) => void;
}

export function getCibilBandBadgeClass(band: CibilBand): string {
  switch (band) {
    case 'EXCELLENT':
      return 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/80 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800';
    case 'GOOD':
      return 'bg-sky-100 text-sky-900 dark:bg-sky-950/80 dark:text-sky-300 border-sky-300 dark:border-sky-800';
    case 'FAIR':
      return 'bg-amber-100 text-amber-900 dark:bg-amber-950/80 dark:text-amber-300 border-amber-300 dark:border-amber-800';
    case 'POOR':
    case 'HIGH_RISK':
      return 'bg-red-100 text-red-900 dark:bg-red-950/80 dark:text-red-300 border-red-300 dark:border-red-800';
    default:
      return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-300 dark:border-slate-700';
  }
}

export function getProgressToneForScore(score: number): string {
  if (score >= 750) return 'lf-progress--emerald';
  if (score >= 700) return 'lf-progress--sky';
  if (score >= 650) return 'lf-progress--amber';
  return 'lf-progress--red';
}

const card = 'rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900';
const muted = 'text-xs text-slate-500 dark:text-slate-400';
const title = 'text-sm font-semibold text-slate-900 dark:text-white';
const primaryBtn =
  'rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60';
const secondaryBtn =
  'rounded-lg border border-emerald-600 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/50';
const chipBtn =
  'rounded-md border border-slate-200 px-2 py-1 font-mono text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800';
const red = 'text-red-600 dark:text-red-400';

const bandLabel = (band: string) => band.charAt(0) + band.slice(1).toLowerCase().replace('_', ' ');
const maskPan = (pan: string) => (pan.length === 10 ? `${pan.slice(0, 3)}•••••${pan.slice(8)}` : pan);

function Stat({ label, value, alert }: { label: string; value: React.ReactNode; alert?: boolean }) {
  return (
    <div>
      <div className={muted}>{label}</div>
      <div className={`mt-0.5 text-base font-semibold tabular-nums ${alert ? red : 'text-slate-900 dark:text-white'}`}>
        {value}
      </div>
    </div>
  );
}

function Row({ label, sub, value, alert }: { label: string; sub?: string; value: React.ReactNode; alert?: boolean }) {
  return (
    <li className="flex items-center justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <div className="truncate text-sm font-medium text-slate-900 dark:text-white">{label}</div>
        {sub && <div className={`truncate ${muted}`}>{sub}</div>}
      </div>
      <div className={`shrink-0 text-right text-sm tabular-nums ${alert ? red : 'text-slate-900 dark:text-white'}`}>
        {value}
      </div>
    </li>
  );
}

function Disclosure({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <details className="group mt-4 border-t border-slate-100 dark:border-slate-800">
      <summary className="flex cursor-pointer list-none items-center justify-between pt-3 text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white [&::-webkit-details-marker]:hidden">
        {label}
        <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
      </summary>
      <div className="pt-3">{children}</div>
    </details>
  );
}

export const EligibilityCheckerView: React.FC<EligibilityCheckerViewProps> = ({
  data,
  currency,
  onRefresh,
  pushToast,
  onProceedToDisburse,
  onQuickCreateClientWithPan,
}) => {
  const defaultClient = data.clients[0] || null;
  const [selectedClientId, setSelectedClientId] = useState<string>(
    defaultClient ? String(defaultClient.id) : 'STANDALONE'
  );
  const [panInput, setPanInput] = useState<string>(defaultClient?.pan_number || '');
  const [applicantName, setApplicantName] = useState<string>(defaultClient?.full_name || '');
  const [manualScoreInput, setManualScoreInput] = useState<string>('');
  const [checkingCibil, setCheckingCibil] = useState(false);
  const [activeReport, setActiveReport] = useState<CibilReport | null>(defaultClient?.cibil_report || null);

  const [loanCategory, setLoanCategory] = useState<LoanCategory>('UNSECURED');
  const [assetType, setAssetType] = useState<SecurityAssetType>('PROPERTY_MORTGAGE');
  const [propertyIdentifier, setPropertyIdentifier] = useState<string>('');
  const [collateralValue, setCollateralValue] = useState<string>('1000000');
  const [requestedAmount, setRequestedAmount] = useState<string>('250000');

  const [evaluation, setEvaluation] = useState<EligibilityEvaluation | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [bureauDetailTab, setBureauDetailTab] = useState<'LOANS' | 'ENQUIRIES'>('LOANS');
  const [tradelineFilter, setTradelineFilter] = useState<'ALL' | 'ACTIVE' | 'CLOSED' | 'LATE'>('ALL');

  const selectedClient: ClientSummary | undefined =
    selectedClientId !== 'STANDALONE' ? data.clients.find((c) => String(c.id) === selectedClientId) : undefined;

  const handleSelectClientChange = (val: string) => {
    setSelectedClientId(val);
    if (val === 'STANDALONE') {
      setPanInput('');
      setApplicantName('');
      setActiveReport(null);
      return;
    }
    const found = data.clients.find((c) => String(c.id) === val);
    if (found) {
      setPanInput(found.pan_number || '');
      setApplicantName(found.full_name);
      setActiveReport(found.cibil_report || null);
    }
  };

  const handleCheckCibil = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedPan = panInput.toUpperCase().replace(/\s+/g, '').trim();
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(cleanedPan)) {
      pushToast('Enter a valid 10-character PAN (e.g. ABCPS4412K).', 'error');
      return;
    }
    setCheckingCibil(true);
    try {
      const res = await api.checkCibil({
        pan_number: cleanedPan,
        client_id: selectedClient ? selectedClient.id : undefined,
        applicant_name: applicantName,
        phone: selectedClient?.phone,
        manual_override_score: manualScoreInput ? Number(manualScoreInput) : undefined,
      });
      setActiveReport(res.report);
      setPanInput(res.report.pan_number);
      pushToast(`CIBIL Score ${res.report.score} (${res.report.score_band}) fetched for PAN ${res.report.pan_number}!`);
      await onRefresh();
    } catch (err: any) {
      pushToast(err?.message || 'CIBIL check failed', 'error');
    } finally {
      setCheckingCibil(false);
    }
  };

  const effectiveScore = activeReport?.score || selectedClient?.cibil_score || 0;
  const effectivePan = activeReport?.pan_number || panInput.toUpperCase().trim();

  const runEligibility = useCallback(async () => {
    setEvaluating(true);
    try {
      const res = await api.checkEligibility({
        client_id: selectedClient ? selectedClient.id : undefined,
        pan_number: effectivePan,
        cibil_score: effectiveScore,
        loan_category: loanCategory,
        asset_type: loanCategory === 'SECURED' ? assetType : 'NONE',
        collateral_value: loanCategory === 'SECURED' ? Number(collateralValue || 0) : 0,
        property_identifier: loanCategory === 'SECURED' ? propertyIdentifier : '',
        requested_amount: Number(requestedAmount || 0),
      });
      setEvaluation(res);
    } catch {
      // ignore transient typing errors
    } finally {
      setEvaluating(false);
    }
  }, [
    selectedClient,
    effectivePan,
    effectiveScore,
    loanCategory,
    assetType,
    collateralValue,
    propertyIdentifier,
    requestedAmount,
  ]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      runEligibility();
    }, 160);
    return () => window.clearTimeout(timer);
  }, [runEligibility]);

  const scoreMeterVal = effectiveScore >= 300 ? Math.min(600, effectiveScore - 300) : 0;
  const band = activeReport?.score_band || selectedClient?.cibil_band || 'UNCHECKED';
  const kpis = data.portfolio_kpis;

  const bureauLoans = (activeReport?.loan_accounts || []).filter((acc) => {
    if (tradelineFilter === 'ACTIVE') return acc.status !== 'CLOSED';
    if (tradelineFilter === 'CLOSED') return acc.status === 'CLOSED';
    if (tradelineFilter === 'LATE') return acc.late_payment_count > 0;
    return true;
  });

  const continueToNewLoan = () => {
    if (!selectedClient || !evaluation) return;
    onProceedToDisburse({
      clientId: selectedClient.id,
      loanCategory,
      assetType: loanCategory === 'SECURED' ? assetType : 'NONE',
      propertyIdentifier: loanCategory === 'SECURED' ? propertyIdentifier : '',
      collateralValue: loanCategory === 'SECURED' ? Number(collateralValue || 0) : 0,
      principal: Number(requestedAmount || 0),
      monthlyRate: evaluation.recommended_monthly_rate,
      collateralNote:
        loanCategory === 'SECURED'
          ? `${SECURITY_ASSET_OPTIONS.find((o) => o.value === assetType)?.shortLabel || 'Secured'}${
              propertyIdentifier ? ` (${propertyIdentifier})` : ''
            } — Valued ${formatMoney(Number(collateralValue || 0), currency)}`
          : 'Unsecured — Promissory Note',
    });
  };

  const verdictStyle =
    evaluation?.verdict === 'ELIGIBLE'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
      : evaluation?.verdict === 'REDUCE_OR_COLLATERALIZE'
      ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300'
      : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300';

  const verdictText =
    evaluation?.verdict === 'ELIGIBLE'
      ? 'Eligible to disburse'
      : evaluation?.verdict === 'REDUCE_OR_COLLATERALIZE'
      ? 'Over limit. Reduce the amount or add collateral.'
      : evaluation?.verdict === 'CIBIL_REQUIRED'
      ? 'Check CIBIL first'
      : 'Not eligible. Hold disbursement.';

  return (
    <div className="space-y-6 text-slate-900 dark:text-slate-100">
      <header>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Eligibility &amp; CIBIL</h2>
        <p className={`mt-0.5 ${muted}`}>
          Secured book {formatMoney(kpis.secured_principal_outstanding, currency)} ({kpis.secured_loans_count}) ·
          Unsecured book {formatMoney(kpis.unsecured_principal_outstanding, currency)} ({kpis.unsecured_loans_count})
        </p>
      </header>

      {/* Two columns on desktop: borrower + score on the left, loan check on the right */}
      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <div className="space-y-6">
          {/* Check borrower */}
          <form onSubmit={handleCheckCibil} className={card}>
            <h3 className={`${title} mb-3`}>Check borrower</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="lf-field !mb-0">
                <label htmlFor="elig-client-select" className="lf-label">
                  Client
                </label>
                <select
                  id="elig-client-select"
                  value={selectedClientId}
                  onChange={(e) => handleSelectClientChange(e.target.value)}
                  className="lf-input"
                >
                  <option value="STANDALONE">Walk-in applicant</option>
                  {data.clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.full_name} ({c.code}){c.cibil_score >= 300 ? ` · ${c.cibil_score}` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="lf-field !mb-0">
                <label htmlFor="elig-pan-input" className="lf-label">
                  PAN
                </label>
                <input
                  id="elig-pan-input"
                  name="pan_number"
                  type="text"
                  required
                  maxLength={10}
                  pattern="^[A-Za-z]{5}[0-9]{4}[A-Za-z]{1}$"
                  value={panInput}
                  onChange={(e) => setPanInput(e.target.value.toUpperCase())}
                  placeholder="ABCPS4412K"
                  autoCorrect="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  className="lf-input font-mono uppercase"
                />
                <div className="lf-error-msg">Format: 5 letters + 4 digits + 1 letter.</div>
              </div>
              {selectedClientId === 'STANDALONE' && (
                <div className="lf-field !mb-0 sm:col-span-2">
                  <label htmlFor="elig-applicant-name" className="lf-label">
                    Applicant name
                  </label>
                  <input
                    id="elig-applicant-name"
                    type="text"
                    value={applicantName}
                    onChange={(e) => setApplicantName(e.target.value)}
                    placeholder="Ramesh Kumar"
                    className="lf-input"
                  />
                </div>
              )}
            </div>

            <button type="submit" disabled={checkingCibil} className={`${primaryBtn} mt-3`}>
              {checkingCibil ? 'Checking…' : 'Check CIBIL'}
            </button>
            {checkingCibil && (
              <progress aria-label="Fetching CIBIL report" className="lf-progress lf-progress--emerald mt-3" />
            )}

            <Disclosure label="More options">
              {selectedClientId !== 'STANDALONE' && (
                <div className="lf-field">
                  <label htmlFor="elig-manual-score" className="lf-label">
                    Manual score (300–900)
                  </label>
                  <input
                    id="elig-manual-score"
                    type="text"
                    inputMode="numeric"
                    pattern="^([3-8][0-9]{2}|900)$"
                    value={manualScoreInput}
                    onChange={(e) => setManualScoreInput(e.target.value)}
                    placeholder="Leave blank to fetch from bureau"
                    className="lf-input"
                  />
                </div>
              )}
              <div className={muted}>Test PANs</div>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {['DKLPP3029F', 'BNMPS9981M', 'SUBPR4412B', 'RISKP1029Z'].map((pan) => (
                  <button key={pan} type="button" onClick={() => setPanInput(pan)} className={chipBtn}>
                    {pan}
                  </button>
                ))}
              </div>
            </Disclosure>
          </form>

          {/* CIBIL result */}
          <section className={card}>
            <div className="flex items-center justify-between">
              <h3 className={title}>CIBIL score</h3>
              {effectiveScore >= 300 && (
                <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${getCibilBandBadgeClass(band)}`}>
                  {bandLabel(band)}
                </span>
              )}
            </div>

            {effectiveScore < 300 ? (
              <p className={`mt-2 ${muted}`}>No score yet. Pick a client or check a PAN.</p>
            ) : (
              <>
                <div className="mt-2 text-2xl font-semibold tabular-nums tracking-tight">
                  {effectiveScore} <span className="text-sm font-normal text-slate-400">/ 900</span>
                </div>
                <progress
                  aria-label="CIBIL score"
                  value={scoreMeterVal}
                  max={600}
                  className={`lf-progress mt-2 !h-1.5 ${getProgressToneForScore(effectiveScore)}`}
                />

                {activeReport && (
                  <>
                    <div className="mt-4 grid grid-cols-2 gap-4 xl:grid-cols-4">
                      <Stat label="Active loans" value={activeReport.active_accounts} />
                      <Stat
                        label="Overdue amount"
                        value={formatMoney(activeReport.total_overdue_amount, currency)}
                        alert={activeReport.total_overdue_amount > 0}
                      />
                      <Stat
                        label="Late payments (36m)"
                        value={activeReport.total_late_payments_count}
                        alert={activeReport.total_late_payments_count > 0}
                      />
                      <Stat label="Enquiries (6m)" value={activeReport.enquiries_last_6m} />
                    </div>

                    <Disclosure label="View bureau details">
                      <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                        <Row
                          label="Total loans"
                          sub={`${activeReport.secured_accounts_count} secured · ${activeReport.unsecured_accounts_count} unsecured`}
                          value={`${activeReport.total_loans_count} (${activeReport.closed_accounts} closed)`}
                        />
                        <Row
                          label="Total sanctioned"
                          value={formatMoney(activeReport.total_sanctioned_amount, currency)}
                        />
                        <Row
                          label="Current balance"
                          sub={`${activeReport.overdue_accounts} overdue account(s)`}
                          value={formatMoney(activeReport.total_current_balance, currency)}
                        />
                        <Row
                          label="DPD"
                          sub={`${activeReport.written_off_settled_count} written-off / settled`}
                          value={`30+: ${activeReport.dpd_30_plus_last_12m} · 60+: ${activeReport.dpd_60_plus_count} · 90+: ${activeReport.dpd_90_plus_npa_count}`}
                        />
                        <Row label="On-time payments" value={`${activeReport.on_time_payment_pct}%`} />
                        <Row
                          label="Enquiries"
                          sub={`3m: ${activeReport.enquiries_last_3m} · 12m: ${activeReport.enquiries_last_12m}`}
                          value={`${activeReport.total_enquiries_count} total`}
                        />
                        <Row
                          label="Utilization"
                          sub={`${activeReport.oldest_tradeline_years} yrs history · ${activeReport.entity_type}`}
                          value={`${activeReport.credit_utilization_pct}%`}
                        />
                      </ul>

                      <div className="mt-4 flex flex-wrap gap-2">
                        {(['LOANS', 'ENQUIRIES'] as const).map((tab) => (
                          <button
                            key={tab}
                            type="button"
                            onClick={() => setBureauDetailTab(tab)}
                            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                              bureauDetailTab === tab
                                ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                                : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            {tab === 'LOANS'
                              ? `Loans (${activeReport.loan_accounts?.length || 0})`
                              : `Enquiries (${activeReport.enquiry_history?.length || 0})`}
                          </button>
                        ))}
                      </div>

                      {bureauDetailTab === 'LOANS' ? (
                        <>
                          <div className="mt-2 flex flex-wrap gap-3">
                            {(['ALL', 'ACTIVE', 'CLOSED', 'LATE'] as const).map((f) => (
                              <button
                                key={f}
                                type="button"
                                onClick={() => setTradelineFilter(f)}
                                className={`text-xs ${
                                  tradelineFilter === f
                                    ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                                }`}
                              >
                                {f === 'LATE' ? 'With late payments' : bandLabel(f)}
                              </button>
                            ))}
                          </div>
                          <ul className="mt-1 divide-y divide-slate-100 dark:divide-slate-800">
                            {bureauLoans.map((acc) => (
                              <Row
                                key={acc.account_no}
                                label={`${acc.lender_name} · ${acc.loan_type}`}
                                sub={`${bandLabel(acc.status)} · ${acc.category === 'SECURED' ? 'Secured' : 'Unsecured'} · ${
                                  acc.account_no
                                } · Opened ${formatPlainDate(acc.opened_date)}${
                                  acc.closed_date ? ` · Closed ${formatPlainDate(acc.closed_date)}` : ''
                                }${acc.late_payment_count > 0 ? ` · ${acc.late_payment_count} late (${acc.max_dpd})` : ''}`}
                                value={
                                  <>
                                    {formatMoney(acc.current_balance, currency)}
                                    <div className={muted}>of {formatMoney(acc.sanctioned_amount, currency)}</div>
                                    {acc.overdue_amount > 0 && (
                                      <div className={`text-xs ${red}`}>
                                        Overdue {formatMoney(acc.overdue_amount, currency)}
                                      </div>
                                    )}
                                  </>
                                }
                                alert={acc.late_payment_count > 0}
                              />
                            ))}
                          </ul>
                        </>
                      ) : (
                        <ul className="mt-1 divide-y divide-slate-100 dark:divide-slate-800">
                          {(activeReport.enquiry_history || []).map((enq, idx) => (
                            <Row
                              key={`${enq.enquiry_date}-${enq.institution}-${idx}`}
                              label={enq.institution}
                              sub={`${formatPlainDate(enq.enquiry_date)} · ${enq.loan_purpose}`}
                              value={formatMoney(enq.enquiry_amount, currency)}
                            />
                          ))}
                        </ul>
                      )}
                    </Disclosure>
                  </>
                )}
              </>
            )}
          </section>
        </div>

        <div>
          {/* Loan check */}
          <section className={card}>
            <div className="flex items-center justify-between">
              <h3 className={title}>Loan check</h3>
              {evaluating && <span className={muted}>Updating…</span>}
            </div>

            <label className="mt-3 flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-slate-200 px-3 py-3 dark:border-slate-700">
              <span>
                <span className="block text-sm font-medium text-slate-900 dark:text-white">Secured loan</span>
                <span className={muted}>Backed by property, gold or other collateral</span>
              </span>
              <span className="relative inline-flex h-6 w-11 shrink-0">
                <input
                  type="checkbox"
                  role="switch"
                  checked={loanCategory === 'SECURED'}
                  onChange={(e) => setLoanCategory(e.target.checked ? 'SECURED' : 'UNSECURED')}
                  className="peer sr-only"
                />
                <span className="absolute inset-0 rounded-full bg-slate-300 transition-colors peer-checked:bg-emerald-600 peer-focus-visible:ring-2 peer-focus-visible:ring-emerald-500 peer-focus-visible:ring-offset-2 dark:bg-slate-700" />
                <span className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white transition-transform peer-checked:translate-x-5" />
              </span>
            </label>

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {loanCategory === 'SECURED' && (
                <>
                  <div className="lf-field !mb-0">
                    <label htmlFor="elig-asset-type" className="lf-label">
                      Asset
                    </label>
                    <select
                      id="elig-asset-type"
                      value={assetType}
                      onChange={(e) => setAssetType(e.target.value as SecurityAssetType)}
                      className="lf-input"
                    >
                      {SECURITY_ASSET_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.shortLabel}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="lf-field !mb-0">
                    <label htmlFor="elig-collateral-val" className="lf-label">
                      Asset value ({currency})
                    </label>
                    <input
                      id="elig-collateral-val"
                      type="text"
                      inputMode="decimal"
                      value={collateralValue}
                      onChange={(e) => setCollateralValue(e.target.value)}
                      placeholder="1000000"
                      className="lf-input tabular-nums"
                    />
                  </div>
                  <div className="lf-field !mb-0 sm:col-span-2">
                    <label htmlFor="elig-prop-id" className="lf-label">
                      Property / asset ID
                    </label>
                    <input
                      id="elig-prop-id"
                      type="text"
                      value={propertyIdentifier}
                      onChange={(e) => setPropertyIdentifier(e.target.value)}
                      placeholder="Optional, used to merge limits on the same property"
                      autoCorrect="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      className="lf-input font-mono text-sm"
                    />
                    {data.mortgaged_properties.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {data.mortgaged_properties.map((mp) => (
                          <button
                            key={mp.property_identifier}
                            type="button"
                            onClick={() => {
                              setPropertyIdentifier(mp.property_identifier);
                              setCollateralValue(String(mp.collateral_value));
                              setAssetType((mp.asset_type as SecurityAssetType) || 'PROPERTY_MORTGAGE');
                            }}
                            title={`Value ${formatMoney(mp.collateral_value, currency)} · ${formatMoney(
                              mp.mortgaged_principal,
                              currency
                            )} used`}
                            className={chipBtn}
                          >
                            {mp.property_identifier}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
              <div className="lf-field !mb-0 sm:col-span-2">
                <label htmlFor="elig-req-amount" className="lf-label">
                  Amount ({currency})
                </label>
                <input
                  id="elig-req-amount"
                  type="text"
                  inputMode="decimal"
                  value={requestedAmount}
                  onChange={(e) => setRequestedAmount(e.target.value)}
                  placeholder="250000"
                  className="lf-input tabular-nums"
                />
              </div>
            </div>

            {evaluation && (
              <div role="status" aria-live="polite">
                <div
                  className={`mt-4 flex items-center gap-2 rounded-lg border px-3 py-2.5 text-sm font-medium ${verdictStyle}`}
                >
                  {evaluation.verdict === 'ELIGIBLE' ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  ) : evaluation.verdict === 'REDUCE_OR_COLLATERALIZE' ? (
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                  ) : (
                    <XCircle className="h-4 w-4 shrink-0" />
                  )}
                  {verdictText}
                </div>

                <div className="mt-4 grid grid-cols-3 gap-4">
                  <Stat
                    label={
                      evaluation.loan_category === 'SECURED'
                        ? `Max limit (${evaluation.max_allowed_ltv_pct}% LTV)`
                        : 'Max limit'
                    }
                    value={formatMoney(evaluation.max_policy_limit, currency)}
                  />
                  <Stat label="Existing exposure" value={formatMoney(evaluation.existing_exposure_deducted, currency)} />
                  <Stat label="Net available" value={formatMoney(evaluation.net_available_limit, currency)} />
                </div>

                {!evaluation.eligible && evaluation.verdict === 'REDUCE_OR_COLLATERALIZE' && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {evaluation.net_available_limit > 0 && (
                      <button
                        type="button"
                        onClick={() => setRequestedAmount(String(evaluation.net_available_limit))}
                        className={secondaryBtn}
                      >
                        Use {formatMoney(evaluation.net_available_limit, currency)}
                      </button>
                    )}
                    {evaluation.loan_category === 'UNSECURED' && (
                      <button type="button" onClick={() => setLoanCategory('SECURED')} className={secondaryBtn}>
                        Switch to secured
                      </button>
                    )}
                  </div>
                )}

                <Disclosure label="Why?">
                  <p className={muted}>{evaluation.summary_message}</p>
                  <ul className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
                    <Row
                      label={evaluation.loan_category === 'SECURED' ? 'Combined LTV' : 'Suggested rate'}
                      value={
                        evaluation.loan_category === 'SECURED'
                          ? `${evaluation.proposed_ltv_pct}% of ${evaluation.max_allowed_ltv_pct}%`
                          : `${evaluation.recommended_monthly_rate}% / month`
                      }
                      alert={
                        evaluation.loan_category === 'SECURED' &&
                        evaluation.proposed_ltv_pct > evaluation.max_allowed_ltv_pct
                      }
                    />
                    {evaluation.net_available_limit > 0 && (
                      <Row
                        label="Requested vs. available"
                        value={`${Math.round((evaluation.requested_amount / evaluation.net_available_limit) * 100)}%`}
                        alert={evaluation.requested_amount > evaluation.net_available_limit}
                      />
                    )}
                    {evaluation.checks.map((chk) => (
                      <li key={chk.id} className="flex items-start gap-2.5 py-2.5">
                        {chk.status === 'PASS' ? (
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                        ) : chk.status === 'WARN' ? (
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                        ) : (
                          <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                        )}
                        <div>
                          <div className="text-sm font-medium text-slate-900 dark:text-white">{chk.label}</div>
                          <div className={muted}>{chk.detail}</div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </Disclosure>

                <div className="mt-4">
                  {selectedClient ? (
                    <button type="button" onClick={continueToNewLoan} className={primaryBtn}>
                      {evaluation.eligible ? 'Continue to new loan' : 'Continue to new loan (override)'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onQuickCreateClientWithPan(effectivePan, applicantName)}
                      className={primaryBtn}
                    >
                      Add as client and continue
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Recent checks */}
      {data.recent_cibil_checks.length > 0 && (
        <section>
          <h3 className={`${title} mb-2`}>Recent checks</h3>
          <ul className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
            {data.recent_cibil_checks.map((chk) => (
              <li
                key={chk.id}
                className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-slate-900 dark:text-white">
                    {chk.applicant_name || 'Applicant'}
                  </div>
                  <div className={`truncate tabular-nums ${muted}`}>
                    <span className="font-mono">{maskPan(chk.pan_number)}</span> ·{' '}
                    {new Date(chk.checked_at).toLocaleString('en-IN', {
                      day: '2-digit',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium tabular-nums ${getCibilBandBadgeClass(
                    chk.score_band
                  )}`}
                >
                  {chk.score}
                </span>
                {chk.report && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedClientId(chk.client_id ? String(chk.client_id) : 'STANDALONE');
                      setPanInput(chk.pan_number);
                      setApplicantName(chk.applicant_name || '');
                      setActiveReport(chk.report);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className={`shrink-0 ${secondaryBtn}`}
                  >
                    View
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};