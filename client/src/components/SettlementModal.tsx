import React, { useEffect, useState } from 'react';
import { api, formatMoney, formatPlainDate } from '../api';
import type { ComputedLoan, SettlementQuote, TransactionItem } from '../types';
import { ModalDialog } from './ModalDialog';

interface Props {
  loan: ComputedLoan | null;
  currency: string;
  today: string;
  paymentModes: Array<{ value: string; label: string }>;
  onClose: () => void;
  onSettled: (receipt: TransactionItem | null, message: string) => void;
  onError: (message: string) => void;
}

/**
 * Settle (close) a loan: the server works out principal + interest up to the chosen day,
 * with the running month charged by days. Interest can be reduced only by an explicit waiver with a reason.
 */
export const SettlementModal: React.FC<Props> = ({ loan, currency, today, paymentModes, onClose, onSettled, onError }) => {
  const [date, setDate] = useState(today);
  const [quote, setQuote] = useState<SettlementQuote | null>(null);
  const [quoteError, setQuoteError] = useState('');
  const [waive, setWaive] = useState('');
  const [waiveReason, setWaiveReason] = useState('');
  const [mode, setMode] = useState('CASH');
  const [ref, setRef] = useState('');
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Fresh form for each loan.
    setDate(today);
    setWaive('');
    setWaiveReason('');
    setMode('CASH');
    setRef('');
    setSure(false);
  }, [loan, today]);

  useEffect(() => {
    setQuote(null);
    setQuoteError('');
    setSure(false);
    if (!loan || !date) return;
    api.getSettlementQuote(loan.id, date).then(setQuote).catch((e) => setQuoteError(e?.message || 'Could not work out the settlement'));
  }, [loan, date]);

  const money = (n: number) => formatMoney(n, currency);
  const waived = Math.round(Number(waive || 0) * 100) / 100;
  const waiveBad = !Number.isFinite(waived) || waived < 0 || (quote ? waived > quote.interest_due + 0.009 : false);
  const collect = quote ? Math.round((quote.total - (waiveBad ? 0 : waived)) * 100) / 100 : 0;
  const canSave = Boolean(quote) && !waiveBad && (waived === 0 || waiveReason.trim()) && sure && !busy;

  const submit = async () => {
    if (!loan || !quote) return;
    setBusy(true);
    try {
      const r = await api.settleLoan(loan.id, {
        date,
        waive_interest: waived,
        waiver_reason: waiveReason.trim(),
        payment_mode: mode,
        reference_no: ref,
        expected_total: collect,
      });
      const receipt = r.receipts.find((t) => t.tx_type === 'REPAYMENT') || null;
      onSettled(
        receipt ? { ...receipt, loan_code: loan.loan_code, client_name: loan.client_name, client_phone: loan.client_phone } : null,
        `${r.loan_code} settled and closed on ${formatPlainDate(r.closed_date)}`
      );
    } catch (e: any) {
      onError(e?.message || 'Could not settle the loan');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalDialog
      open={Boolean(loan)}
      onClose={onClose}
      title={loan ? `Settle loan — ${loan.loan_code}` : 'Settle loan'}
      subtitle={loan ? `${loan.client_name || ''} · ${loan.monthly_interest_rate}%/mo ${loan.interest_type === 'FIXED' ? 'Fixed' : 'Reducing'}` : undefined}
      maxWidthClass="max-w-2xl"
    >
      <div className="lf-field">
        <label htmlFor="settle-date" className="lf-label">Settlement date</label>
        <input id="settle-date" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} className="lf-input" />
      </div>

      {quoteError && <p className="mb-4 rounded-xl border border-[#FFBB00] bg-[#FFBB00]/10 p-3 text-sm">{quoteError}</p>}
      {!quote && !quoteError && <p className="mb-4 text-sm text-slate-500">Working out the settlement…</p>}

      {quote && (
        <>
          {/* How the interest is worked out, month by month */}
          <div className="mb-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
            <table className="w-full min-w-[30rem] text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 dark:bg-slate-800">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Period</th>
                  <th className="px-3 py-2 text-left font-medium">Calculation</th>
                  <th className="px-3 py-2 text-right font-medium">Interest</th>
                  <th className="px-3 py-2 text-right font-medium">Still due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {quote.months.length === 0 && (
                  <tr><td colSpan={4} className="px-3 py-3 text-center text-slate-500">No interest outstanding.</td></tr>
                )}
                {quote.months.map((m) => (
                  <tr key={m.cycle_no}>
                    <td className="whitespace-nowrap px-3 py-2">{formatPlainDate(m.period_start)} → {formatPlainDate(m.due_date)}</td>
                    <td className="px-3 py-2 text-xs text-slate-500 dark:text-slate-400">
                      {money(m.principal_basis)} × {m.rate}%
                      {m.pro_rata && <> × {m.period_days}/{m.month_days} days</>}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(m.interest_amount)}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{money(m.unpaid_amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <dl className="mb-4 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
            <dt className="text-slate-500">Principal owed</dt><dd className="text-right tabular-nums">{money(quote.principal)}</dd>
            <dt className="text-slate-500">Interest due up to {formatPlainDate(quote.date)}</dt><dd className="text-right tabular-nums">{money(quote.interest_due)}</dd>
            {!waiveBad && waived > 0 && (<><dt className="text-slate-500">Interest waived</dt><dd className="text-right tabular-nums">− {money(waived)}</dd></>)}
            <dt className="border-t border-slate-200 pt-1 font-semibold dark:border-slate-700">Amount to collect</dt>
            <dd className="border-t border-slate-200 pt-1 text-right text-lg font-bold tabular-nums dark:border-slate-700">{money(collect)}</dd>
          </dl>
          {quote.interest_excess > 0 && (
            <p className="mb-4 rounded-xl border border-[#FFBB00] bg-[#FFBB00]/10 p-3 text-xs">
              Interest already received is {money(quote.interest_excess)} more than the interest up to this date. It is not refunded automatically.
            </p>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="lf-field">
              <label htmlFor="settle-waive" className="lf-label">Waive interest (optional)</label>
              <input id="settle-waive" inputMode="decimal" value={waive} onChange={(e) => setWaive(e.target.value)} placeholder="0" className="lf-input" />
              {waiveBad && <p className="mt-1 text-xs font-medium text-[#8a6100] dark:text-[#ffc61f]">Up to {money(quote.interest_due)}.</p>}
            </div>
            <div className="lf-field">
              <label htmlFor="settle-waive-reason" className="lf-label">Reason for waiver{waived > 0 ? ' *' : ''}</label>
              <input id="settle-waive-reason" value={waiveReason} onChange={(e) => setWaiveReason(e.target.value)} disabled={!(waived > 0)} maxLength={500} className="lf-input" />
            </div>
            <div className="lf-field">
              <label htmlFor="settle-mode" className="lf-label">Payment mode</label>
              <select id="settle-mode" value={mode} onChange={(e) => setMode(e.target.value)} className="lf-input">
                {paymentModes.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </div>
            <div className="lf-field">
              <label htmlFor="settle-ref" className="lf-label">Reference #</label>
              <input id="settle-ref" value={ref} onChange={(e) => setRef(e.target.value)} className="lf-input" />
            </div>
          </div>

          <label className="mb-4 flex items-start gap-2 text-sm">
            <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="mt-0.5 accent-[#FFBB00]" />
            <span>I have collected {money(collect)}{waived > 0 && !waiveBad ? ` and approve waiving ${money(waived)} of interest` : ''}. Close the loan.</span>
          </label>
        </>
      )}

      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold dark:border-slate-700">Cancel</button>
        <button type="button" disabled={!canSave} onClick={submit} className="rounded-xl bg-[#FFBB00] px-5 py-2.5 text-sm font-semibold text-black disabled:cursor-not-allowed disabled:opacity-50">
          {busy ? 'Settling…' : `Settle & close${quote ? ` (${money(collect)})` : ''}`}
        </button>
      </div>
    </ModalDialog>
  );
};
