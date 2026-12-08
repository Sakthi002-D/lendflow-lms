import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, History, Info } from 'lucide-react';
import type {
  ComputedLoan,
  LoanChangeLogItem,
  LoanEditChanges,
  LoanEditField,
  LoanEditPreview,
  LoanEditSnapshot,
  TransactionItem,
} from '../types';
import { ApiError, SECURITY_ASSET_OPTIONS, api, formatAssetTypeLabel, formatMoney, formatPlainDate } from '../api';
import { ModalDialog } from './ModalDialog';

interface EditLoanModalProps {
  loan: ComputedLoan | null;
  transactions: TransactionItem[];
  currency: string;
  onClose: () => void;
  /** Called after a successful save; should reload the portfolio data. */
  onSaved: (loanCode: string) => Promise<void> | void;
  pushToast: (text: string, tone?: 'success' | 'error') => void;
}

type FormState = Record<LoanEditField, string>;

const MONEY_FIELDS = new Set<LoanEditField>(['principal_amount', 'collateral_value']);
const DATE_FIELDS = new Set<LoanEditField>(['disbursement_date', 'maturity_date']);

/** Same canonical form the server uses, so unchanged fields are not sent. */
function canonical(field: LoanEditField, value: string): string {
  const v = value.trim();
  if (MONEY_FIELDS.has(field)) return v === '' ? '' : Number(v).toFixed(2);
  if (field === 'monthly_interest_rate') return v === '' ? '' : String(Number(v));
  if (field === 'due_day') return v === '' ? '' : String(Number(v));
  return v;
}

function initialForm(loan: ComputedLoan, disbursementAmount: number): FormState {
  return {
    principal_amount: disbursementAmount.toFixed(2),
    disbursement_date: loan.disbursement_date,
    monthly_interest_rate: String(loan.monthly_interest_rate),
    interest_type: loan.interest_type,
    due_day: String(loan.due_day),
    maturity_date: loan.maturity_date || '',
    loan_category: loan.loan_category,
    asset_type: loan.asset_type && loan.asset_type !== 'NONE' ? loan.asset_type : 'PROPERTY_MORTGAGE',
    property_identifier: loan.property_identifier || '',
    collateral_value: Number(loan.collateral_value || 0).toFixed(2),
    collateral_note: loan.collateral_note || '',
    notes: loan.notes || '',
  };
}

export const EditLoanModal: React.FC<EditLoanModalProps> = ({ loan, transactions, currency, onClose, onSaved, pushToast }) => {
  const disbursementAmount = useMemo(() => {
    if (!loan) return 0;
    const d = transactions.find((t) => t.loan_id === loan.id && t.tx_type === 'DISBURSEMENT');
    return d ? Number(d.principal_component) : loan.principal_disbursed;
  }, [loan, transactions]);
  const topUps = useMemo(
    () => (loan ? transactions.filter((t) => t.loan_id === loan.id && t.tx_type === 'TOP_UP').length : 0),
    [loan, transactions]
  );

  const [form, setForm] = useState<FormState | null>(null);
  const [step, setStep] = useState<'form' | 'review'>('form');
  const [preview, setPreview] = useState<LoanEditPreview | null>(null);
  const [reason, setReason] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<LoanChangeLogItem[] | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  useEffect(() => {
    if (!loan) return;
    setForm(initialForm(loan, disbursementAmount));
    setStep('form');
    setPreview(null);
    setReason('');
    setAcknowledged(false);
    setError(null);
    setHistory(null);
    setShowHistory(false);
    api.getLoanHistory(loan.id).then(setHistory).catch(() => setHistory([]));
    // Only when a different loan is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loan?.id]);

  if (!loan || !form) return <ModalDialog open={false} onClose={onClose} title="Edit loan">{null}</ModalDialog>;

  const initial = initialForm(loan, disbursementAmount);
  const set = (field: LoanEditField) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => (f ? { ...f, [field]: e.target.value } : f));

  const changedFields = (Object.keys(form) as LoanEditField[]).filter(
    (k) => canonical(k, form[k]) !== canonical(k, initial[k])
  );

  const buildChanges = (): LoanEditChanges => {
    const out: LoanEditChanges = {};
    for (const k of changedFields) out[k] = form[k].trim();
    // Collateral fields only make sense together with the loan type.
    if (form.loan_category === 'SECURED' && changedFields.includes('loan_category')) {
      out.asset_type = form.asset_type;
      out.property_identifier = form.property_identifier.trim();
      out.collateral_value = form.collateral_value.trim() || '0';
    }
    return out;
  };

  const showValue = (field: LoanEditField, value: string) => {
    if (value === '') return '—';
    if (MONEY_FIELDS.has(field)) return formatMoney(Number(value), currency);
    if (DATE_FIELDS.has(field)) return formatPlainDate(value);
    if (field === 'monthly_interest_rate') return `${value}% / month`;
    if (field === 'interest_type') return value === 'FIXED' ? 'Fixed (on original principal)' : 'Reducing (on outstanding)';
    if (field === 'loan_category') return value === 'SECURED' ? 'Secured' : 'Unsecured';
    if (field === 'asset_type') return value === 'NONE' ? '—' : formatAssetTypeLabel(value);
    if (field === 'due_day') return `Day ${value} of the month`;
    return value;
  };

  const handleReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (changedFields.length === 0) {
      setError('Nothing has been changed yet.');
      return;
    }
    setBusy(true);
    try {
      const p = await api.previewLoanEdit(loan.id, buildChanges());
      if (p.changes.length === 0) {
        setError('Nothing would change: the new values are the same as the current ones.');
        return;
      }
      setPreview(p);
      setAcknowledged(false);
      setStep('review');
    } catch (err) {
      setError((err as Error)?.message || 'Could not check the change.');
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async () => {
    if (!preview) return;
    setError(null);
    if (preview.financial && !reason.trim()) {
      setError('Please give a reason for this correction (it is kept in the loan history).');
      return;
    }
    if (preview.financial && !acknowledged) {
      setError('Please confirm that you have reviewed the impact on balances.');
      return;
    }
    setBusy(true);
    try {
      await api.updateLoan(loan.id, buildChanges(), reason.trim(), preview.financial);
      pushToast(`Loan ${loan.loan_code} updated`);
      await onSaved(loan.loan_code);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CONFIRM_REQUIRED') {
        setError('The change needs confirmation. Review the impact again and confirm.');
      } else {
        setError((err as Error)?.message || 'Could not save the change.');
      }
    } finally {
      setBusy(false);
    }
  };

  const secured = form.loan_category === 'SECURED';
  const fieldClass = (f: LoanEditField) =>
    `lf-input ${changedFields.includes(f) ? 'ring-2 ring-emerald-500/60 border-emerald-500' : ''}`;

  const impactRows: Array<{ label: string; key: keyof LoanEditSnapshot; kind: 'money' | 'date' | 'text' | 'count' }> = [
    { label: 'Principal disbursed (incl. top-ups)', key: 'principal_disbursed', kind: 'money' },
    { label: 'Principal outstanding', key: 'principal_outstanding', kind: 'money' },
    { label: 'Interest charged up to today', key: 'interest_charged_to_date', kind: 'money' },
    { label: 'Interest received', key: 'total_interest_paid', kind: 'money' },
    { label: 'Interest unpaid (overdue)', key: 'accrued_interest_unpaid', kind: 'money' },
    { label: 'Interest paid in advance', key: 'advance_interest_credit', kind: 'money' },
    { label: 'Total outstanding', key: 'total_outstanding', kind: 'money' },
    { label: 'Next due date', key: 'next_due_date', kind: 'date' },
    { label: 'Next due amount', key: 'next_due_amount', kind: 'money' },
    { label: 'Overdue periods', key: 'overdue_cycles_count', kind: 'count' },
    { label: 'Status', key: 'status', kind: 'text' },
  ];
  const fmtImpact = (kind: string, v: unknown) => {
    if (v === null || v === undefined || v === '') return '—';
    if (kind === 'money') return formatMoney(Number(v), currency);
    if (kind === 'date') return formatPlainDate(String(v));
    return String(v);
  };

  return (
    <ModalDialog
      open={Boolean(loan)}
      onClose={onClose}
      title={`Edit loan ${loan.loan_code}`}
      subtitle={`${loan.client_name || 'Client'} · corrections apply to the whole loan; payments stay as recorded`}
      maxWidthClass="max-w-2xl"
    >
      {step === 'form' && (
        <form onSubmit={handleReview} noValidate>
          <fieldset className="mb-4">
            <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Amount &amp; interest</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="lf-field !mb-0">
                <label htmlFor="edit-principal" className="lf-label">Principal given on loan date ({currency})</label>
                <input id="edit-principal" type="text" inputMode="decimal" value={form.principal_amount} onChange={set('principal_amount')} className={fieldClass('principal_amount')} />
                {topUps > 0 && (
                  <p className="mt-1 text-[11px] text-slate-500">Top-ups ({topUps}) are separate entries and are not changed here.</p>
                )}
              </div>
              <div className="lf-field !mb-0">
                <label htmlFor="edit-date" className="lf-label">Loan date</label>
                <input id="edit-date" type="date" max={new Date().toLocaleDateString('en-CA')} value={form.disbursement_date} onChange={set('disbursement_date')} className={fieldClass('disbursement_date')} />
              </div>
              <div className="lf-field !mb-0">
                <label htmlFor="edit-rate" className="lf-label">Interest rate (% per month)</label>
                <input id="edit-rate" type="text" inputMode="decimal" value={form.monthly_interest_rate} onChange={set('monthly_interest_rate')} className={fieldClass('monthly_interest_rate')} />
              </div>
              <div className="lf-field !mb-0">
                <label htmlFor="edit-type" className="lf-label">Interest calculated on</label>
                <select id="edit-type" value={form.interest_type} onChange={set('interest_type')} className={fieldClass('interest_type')}>
                  <option value="REDUCING">Reducing (outstanding principal)</option>
                  <option value="FIXED">Fixed (original principal)</option>
                </select>
              </div>
              <div className="lf-field !mb-0">
                <label htmlFor="edit-dueday" className="lf-label">Interest due day (1–31)</label>
                <input id="edit-dueday" type="text" inputMode="numeric" value={form.due_day} onChange={set('due_day')} className={fieldClass('due_day')} />
              </div>
              <div className="lf-field !mb-0">
                <label htmlFor="edit-maturity" className="lf-label">Due / maturity date (optional)</label>
                <input id="edit-maturity" type="date" value={form.maturity_date} onChange={set('maturity_date')} className={fieldClass('maturity_date')} />
              </div>
            </div>
          </fieldset>

          <fieldset className="mb-4">
            <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Loan type &amp; collateral</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="lf-field !mb-0">
                <label htmlFor="edit-category" className="lf-label">Loan type</label>
                <select id="edit-category" value={form.loan_category} onChange={set('loan_category')} className={fieldClass('loan_category')}>
                  <option value="UNSECURED">Unsecured</option>
                  <option value="SECURED">Secured (against collateral)</option>
                </select>
              </div>
              {secured && (
                <>
                  <div className="lf-field !mb-0">
                    <label htmlFor="edit-asset" className="lf-label">Collateral type</label>
                    <select id="edit-asset" value={form.asset_type} onChange={set('asset_type')} className={fieldClass('asset_type')}>
                      {SECURITY_ASSET_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="lf-field !mb-0">
                    <label htmlFor="edit-propid" className="lf-label">Property / asset ID</label>
                    <input id="edit-propid" type="text" value={form.property_identifier} onChange={set('property_identifier')} className={fieldClass('property_identifier')} />
                  </div>
                  <div className="lf-field !mb-0">
                    <label htmlFor="edit-colval" className="lf-label">Collateral value ({currency})</label>
                    <input id="edit-colval" type="text" inputMode="decimal" value={form.collateral_value} onChange={set('collateral_value')} className={fieldClass('collateral_value')} />
                  </div>
                </>
              )}
            </div>
            {!secured && initial.loan_category === 'SECURED' && (
              <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">Changing to unsecured clears the collateral type, ID and value.</p>
            )}
            <div className="lf-field !mb-0 mt-3">
              <label htmlFor="edit-colnote" className="lf-label">Collateral details</label>
              <textarea id="edit-colnote" rows={2} value={form.collateral_note} onChange={set('collateral_note')} className={fieldClass('collateral_note')} />
            </div>
          </fieldset>

          <div className="lf-field">
            <label htmlFor="edit-notes" className="lf-label">Notes</label>
            <textarea id="edit-notes" rows={2} value={form.notes} onChange={set('notes')} className={fieldClass('notes')} />
          </div>

          {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">{error}</p>}

          <HistoryPanel history={history} open={showHistory} onToggle={() => setShowHistory((v) => !v)} showValue={showValue} />

          <div className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold dark:border-slate-700">Cancel</button>
            <button type="submit" disabled={busy || changedFields.length === 0} className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50">
              {busy ? 'Checking…' : `Review ${changedFields.length || ''} change${changedFields.length === 1 ? '' : 's'}`}
            </button>
          </div>
        </form>
      )}

      {step === 'review' && preview && (
        <div>
          <h4 className="mb-2 text-sm font-semibold">What changes</h4>
          <ul className="mb-4 divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-700">
            {preview.changes.map((c) => (
              <li key={c.field} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-sm">
                <span className="w-full font-medium sm:w-48">{c.label}{c.financial && <span className="ml-1.5 rounded bg-amber-100 px-1 py-0.5 text-[10px] font-semibold uppercase text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">affects balance</span>}</span>
                <span className="text-slate-500 line-through decoration-slate-300">{showValue(c.field, c.old_value)}</span>
                <ArrowRight className="h-3.5 w-3.5 text-slate-400" aria-hidden />
                <span className="font-semibold">{showValue(c.field, c.new_value)}</span>
              </li>
            ))}
          </ul>

          {preview.financial && (
            <>
              <h4 className="mb-2 text-sm font-semibold">Impact on this loan (as of today)</h4>
              <div className="mb-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500 dark:bg-slate-800/60">
                    <tr><th className="px-3 py-2 text-left font-medium"> </th><th className="px-3 py-2 text-right font-medium">Before</th><th className="px-3 py-2 text-right font-medium">After</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {impactRows.map((r) => {
                      const b = preview.before[r.key];
                      const a = preview.after[r.key];
                      const differs = String(b) !== String(a);
                      return (
                        <tr key={r.key} className={differs ? 'bg-amber-50/60 dark:bg-amber-900/10' : ''}>
                          <td className="px-3 py-1.5 text-slate-600 dark:text-slate-300">{r.label}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-slate-500">{fmtImpact(r.kind, b)}</td>
                          <td className={`px-3 py-1.5 text-right tabular-nums ${differs ? 'font-semibold' : ''}`}>{fmtImpact(r.kind, a)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {preview.warnings.length > 0 && (
            <ul className="mb-4 space-y-1.5 rounded-xl bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-900/20 dark:text-amber-200">
              {preview.warnings.map((w) => (
                <li key={w} className="flex gap-2"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{w}</li>
              ))}
            </ul>
          )}
          <p className="mb-4 flex gap-2 text-xs text-slate-500">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            {preview.unchanged_records.payments} payment / waiver entr{preview.unchanged_records.payments === 1 ? 'y' : 'ies'} and {preview.unchanged_records.top_ups} top-up{preview.unchanged_records.top_ups === 1 ? '' : 's'} stay exactly as recorded. No new loan is created.
          </p>

          <div className="lf-field">
            <label htmlFor="edit-reason" className="lf-label">Reason for the change{preview.financial ? ' *' : ' (optional)'}</label>
            <input id="edit-reason" type="text" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Principal typed wrongly at creation" className="lf-input" />
          </div>
          {preview.financial && (
            <label className="mb-3 flex items-start gap-2 text-sm">
              <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} className="mt-0.5 h-4 w-4" />
              I have reviewed the impact on balances and interest and want to save this correction.
            </label>
          )}

          {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">{error}</p>}

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { setStep('form'); setError(null); }} disabled={busy} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold dark:border-slate-700">Back</button>
            <button
              type="button"
              onClick={handleSave}
              disabled={busy || (preview.financial && (!acknowledged || !reason.trim()))}
              className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? 'Saving…' : preview.financial ? 'Confirm & save' : 'Save changes'}
            </button>
          </div>
        </div>
      )}
    </ModalDialog>
  );
};

const HistoryPanel: React.FC<{
  history: LoanChangeLogItem[] | null;
  open: boolean;
  onToggle: () => void;
  showValue: (field: LoanEditField, value: string) => string;
}> = ({ history, open, onToggle, showValue }) => (
  <div className="rounded-xl border border-slate-200 dark:border-slate-700">
    <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium">
      <History className="h-4 w-4 text-slate-400" aria-hidden />
      Change history {history ? `(${history.length})` : ''}
    </button>
    {open && (
      <div className="max-h-56 overflow-y-auto border-t border-slate-100 px-3 py-2 text-xs dark:border-slate-800">
        {history === null && <p className="text-slate-500">Loading…</p>}
        {history && history.length === 0 && <p className="text-slate-500">No edits yet.</p>}
        {history && history.length > 0 && (
          <ul className="space-y-2">
            {history.map((h) => (
              <li key={h.id}>
                <div className="text-slate-500">
                  {new Date(h.changed_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                  {h.changed_by ? ` · ${h.changed_by}` : ''}
                </div>
                <div>
                  <span className="font-medium">{h.label}:</span> {showValue(h.field, h.old_value)} → <span className="font-semibold">{showValue(h.field, h.new_value)}</span>
                </div>
                {h.reason && <div className="text-slate-500">Reason: {h.reason}</div>}
              </li>
            ))}
          </ul>
        )}
      </div>
    )}
  </div>
);
