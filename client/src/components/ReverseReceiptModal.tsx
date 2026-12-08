import React, { useEffect, useState } from 'react';
import { api, formatMoney, formatPlainDate } from '../api';
import type { ReversalPreview, TransactionItem } from '../types';
import { ModalDialog } from './ModalDialog';

interface Props {
  tx: TransactionItem | null;
  currency: string;
  onClose: () => void;
  onDone: (message: string) => void;
  onError: (message: string) => void;
}

/**
 * Reverse a receipt instead of deleting it. Shows the effect first; needs a reason and a tick.
 * The original receipt stays on record, marked reversed.
 */
export const ReverseReceiptModal: React.FC<Props> = ({ tx, currency, onClose, onDone, onError }) => {
  const [preview, setPreview] = useState<ReversalPreview | null>(null);
  const [loadError, setLoadError] = useState('');
  const [reason, setReason] = useState('');
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);

  // Load the effect of the reversal each time a receipt is chosen.
  useEffect(() => {
    setPreview(null);
    setLoadError('');
    setReason('');
    setSure(false);
    if (!tx) return;
    api.reversePreview(tx.id).then(setPreview).catch((e) => setLoadError(e?.message || 'Could not check this reversal'));
  }, [tx]);

  const submit = async () => {
    if (!tx) return;
    setBusy(true);
    try {
      const r = await api.reverseTransaction(tx.id, reason.trim());
      onDone(`${tx.receipt_no} reversed${r.loan_status === 'ACTIVE' && preview?.reopens_loan ? ' — loan reopened' : ''}`);
    } catch (e: any) {
      onError(e?.message || 'Could not reverse the receipt');
    } finally {
      setBusy(false);
    }
  };

  const money = (n: number) => formatMoney(n, currency);
  const rows: Array<[string, (f: ReversalPreview['before']) => string]> = [
    ['Status', (f) => f.status],
    ['Principal owed', (f) => money(f.principal_outstanding)],
    ['Unpaid interest (due)', (f) => money(f.accrued_interest_unpaid)],
    ['Total outstanding', (f) => money(f.total_outstanding)],
    ['Interest received', (f) => money(f.total_interest_paid)],
    ['Next due', (f) => (f.next_due_date ? `${money(f.next_due_amount)} on ${formatPlainDate(f.next_due_date)}` : '—')],
  ];

  return (
    <ModalDialog open={Boolean(tx)} onClose={onClose} title={tx ? `Reverse receipt ${tx.receipt_no}` : 'Reverse receipt'} subtitle="The receipt stays on record, marked reversed. It no longer counts in any balance.">
      {loadError && <p className="mb-4 rounded-xl border border-[#FFBB00] bg-[#FFBB00]/10 p-3 text-sm">{loadError}</p>}
      {!preview && !loadError && <p className="text-sm text-slate-500">Checking the effect…</p>}
      {preview && (
        <>
          <p className="mb-3 text-sm">
            {preview.loan_code} · {preview.tx_type.toLowerCase()} of <strong>{money(preview.total_amount)}</strong> on {formatPlainDate(preview.tx_date)}
            {preview.tx_type !== 'TOP_UP' && ` (interest ${money(preview.interest_component)} + principal ${money(preview.principal_component)})`}
          </p>
          <div className="mb-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 dark:bg-slate-800">
                <tr><th className="px-3 py-2 text-left font-medium"> </th><th className="px-3 py-2 text-right font-medium">Now</th><th className="px-3 py-2 text-right font-medium">After reversal</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map(([label, f]) => {
                  const a = f(preview.before);
                  const b = f(preview.after);
                  return (
                    <tr key={label}>
                      <td className="px-3 py-2 text-slate-500">{label}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{a}</td>
                      <td className={`px-3 py-2 text-right tabular-nums ${a !== b ? 'font-semibold' : ''}`}>{b}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {preview.reopens_loan && (
            <p className="mb-4 rounded-xl border border-[#FFBB00] bg-[#FFBB00]/10 p-3 text-sm font-medium">This loan is closed. Reversing this receipt will reopen it.</p>
          )}
          <div className="lf-field">
            <label htmlFor="rev-reason" className="lf-label">Reason *</label>
            <input id="rev-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="e.g. Entered twice, cheque bounced" className="lf-input" />
          </div>
          <label className="mb-4 flex items-start gap-2 text-sm">
            <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="mt-0.5 accent-[#FFBB00]" />
            <span>I have checked the effect above and want to reverse this receipt.</span>
          </label>
        </>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold dark:border-slate-700">Cancel</button>
        <button
          type="button"
          disabled={!preview || !reason.trim() || !sure || busy}
          onClick={submit}
          className="rounded-xl bg-[#FFBB00] px-5 py-2.5 text-sm font-semibold text-black disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? 'Reversing…' : 'Reverse receipt'}
        </button>
      </div>
    </ModalDialog>
  );
};
