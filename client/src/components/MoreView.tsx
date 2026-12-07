import React, { useState } from 'react';
import {
  Building2,
  Copy,
  Database,
  Download,
  FileSpreadsheet,
  LogOut,
  Percent,
  Receipt,
  Search,
  Settings2,
  Share2,
  ShieldCheck,
  Smartphone,
  Trash2,
} from 'lucide-react';
import type { BootstrapData, ComputedLoan } from '../types';
import { api, formatMoney, formatPlainDate, getApiBaseUrl } from '../api';
import { exportPortfolioToExcel, generatePaymentReceiptPdf } from '../exports';
import type { ToastMessage } from './ToastStack';

type Section = 'receipts' | 'settings' | 'data';

interface MoreViewProps {
  data: BootstrapData;
  currency: string;
  loansMap: Map<number, ComputedLoan>;
  receiptSearch: string;
  onReceiptSearch: (value: string) => void;
  filteredTransactions: BootstrapData['transactions'];
  submitting: boolean;
  onSaveSettings: (e: React.FormEvent<HTMLFormElement>) => void;
  onOpenEligibility: () => void;
  onRefresh: () => Promise<void> | void;
  onConfirmReset: (mode: 'CLEAR' | 'DEMO') => void;
  pushToast: (text: string, tone?: ToastMessage['tone']) => void;
  username: string;
  onLogout: () => void;
}

const card = 'rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900';
const muted = 'text-xs text-slate-500 dark:text-slate-400';
const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-slate-900';
const iconBox =
  'grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400';
const iconBtn = `grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 ${focusRing}`;
const outlineBtn = `inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 ${focusRing}`;
const smallLabel = 'lf-label !text-xs !font-medium text-slate-500 dark:text-slate-400';
const th = 'px-4 py-2.5 text-left text-xs font-medium text-slate-500 dark:text-slate-400';

const SECTIONS: { id: Section; label: string; icon: React.ElementType }[] = [
  { id: 'receipts', label: 'Receipts', icon: Receipt },
  { id: 'settings', label: 'Settings', icon: Settings2 },
  { id: 'data', label: 'Data & app', icon: Database },
];
const sideItem = `flex w-full items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-left text-sm font-medium ${focusRing}`;
const sideIdle =
  'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white';

function Card({ icon: Icon, heading, hint, children }: { icon: React.ElementType; heading: string; hint: string; children: React.ReactNode }) {
  return (
    <section className={`${card} p-4 sm:p-5`}>
      <div className="mb-4 flex items-start gap-3">
        <span className={iconBox} aria-hidden>
          <Icon className="h-4 w-4" />
        </span>
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{heading}</h3>
          <p className={muted}>{hint}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

function EmptyState({ icon: Icon, text }: { icon: React.ElementType; text: string }) {
  return (
    <div className={`${card} flex flex-col items-center gap-2 px-4 py-12 text-center`}>
      <span className="grid h-10 w-10 place-items-center rounded-full bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
        <Icon className="h-5 w-5" aria-hidden />
      </span>
      <p className={muted}>{text}</p>
    </div>
  );
}

function PanelHeader({ title, hint }: { title: string; hint: string }) {
  return (
    <div>
      <h2 className="text-base font-semibold text-slate-900 dark:text-white">{title}</h2>
      <p className={muted}>{hint}</p>
    </div>
  );
}

export const MoreView: React.FC<MoreViewProps> = ({
  data,
  currency,
  loansMap,
  receiptSearch,
  onReceiptSearch,
  filteredTransactions,
  submitting,
  onSaveSettings,
  onOpenEligibility,
  onRefresh,
  onConfirmReset,
  pushToast,
  username,
  onLogout,
}) => {
  const [tab, setTab] = useState<Section>('receipts');
  const [visibleReceipts, setVisibleReceipts] = useState(10);
  const s = data.settings;

  // Arrow keys move between sidebar items
  const onTabKey = (e: React.KeyboardEvent, index: number) => {
    const forward = e.key === 'ArrowDown' || e.key === 'ArrowRight';
    const back = e.key === 'ArrowUp' || e.key === 'ArrowLeft';
    if (!forward && !back) return;
    e.preventDefault();
    const next = (index + (forward ? 1 : SECTIONS.length - 1)) % SECTIONS.length;
    setTab(SECTIONS[next].id);
    document.getElementById(`more-tab-${SECTIONS[next].id}`)?.focus();
  };

  const exportExcel = () => {
    exportPortfolioToExcel(data);
    pushToast('Exported LendFlow Portfolio Excel (.xlsx)!');
  };

  const copyUrl = async (url: string) => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard is unavailable in this browser.');
      await navigator.clipboard.writeText(url);
      pushToast('Android URL copied to clipboard.', 'info');
    } catch (err: any) {
      pushToast(err?.message || 'Could not copy the Android URL.', 'error');
    }
  };

  const unsecuredFields = [
    { id: 'set-cibil-min', name: 'cibil_min_unsecured', label: 'Minimum CIBIL score', value: s.cibil_min_unsecured || '650' },
    { id: 'set-unsec-exc', name: 'unsecured_limit_excellent', label: 'Max amount (750+)', value: s.unsecured_limit_excellent || '500000' },
    { id: 'set-unsec-good', name: 'unsecured_limit_good', label: 'Max amount (700–749)', value: s.unsecured_limit_good || '300000' },
    { id: 'set-unsec-fair', name: 'unsecured_limit_fair', label: 'Max amount (650–699)', value: s.unsecured_limit_fair || '100000' },
  ];
  const ltvFields = [
    { id: 'set-ltv-exc', name: 'property_ltv_excellent', label: 'LTV % (750+)', value: s.property_ltv_excellent || '70' },
    { id: 'set-ltv-good', name: 'property_ltv_good', label: 'LTV % (700–749)', value: s.property_ltv_good || '60' },
    { id: 'set-ltv-fair', name: 'property_ltv_fair', label: 'LTV % (650–699)', value: s.property_ltv_fair || '50' },
    { id: 'set-ltv-sub', name: 'property_ltv_subprime', label: 'LTV % (below 650)', value: s.property_ltv_subprime || '40' },
  ];

  return (
    <div className="w-full lg:flex lg:items-start lg:gap-8">
      {/* In-page sidebar */}
      <nav aria-label="More sections" className="mb-6 lg:sticky lg:top-24 lg:mb-0 lg:w-56 lg:shrink-0">
        <div role="tablist" aria-orientation="vertical" className="flex gap-1 overflow-x-auto lg:flex-col">
          {SECTIONS.map((item, i) => (
            <button
              key={item.id}
              id={`more-tab-${item.id}`}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              aria-controls={`more-panel-${item.id}`}
              tabIndex={tab === item.id ? 0 : -1}
              onClick={() => setTab(item.id)}
              onKeyDown={(e) => onTabKey(e, i)}
              className={`${sideItem} ${
                tab === item.id ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300' : sideIdle
              }`}
            >
              <item.icon className={`h-4 w-4 shrink-0 ${tab === item.id ? '' : 'text-slate-400'}`} aria-hidden />
              <span className="flex-1">{item.label}</span>
              {item.id === 'receipts' && <span className="text-xs tabular-nums text-slate-400">{data.transactions.length}</span>}
            </button>
          ))}
        </div>

        <div className="mt-3 border-t border-slate-200 pt-3 dark:border-slate-800">
          <p className="mb-1 hidden px-3 text-[11px] font-medium text-slate-400 lg:block">Shortcuts</p>
          <div className="flex gap-1 overflow-x-auto lg:flex-col">
            <button type="button" onClick={onOpenEligibility} className={`${sideItem} ${sideIdle}`}>
              <ShieldCheck className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
              Eligibility &amp; CIBIL
            </button>
            <button type="button" onClick={exportExcel} className={`${sideItem} ${sideIdle}`}>
              <FileSpreadsheet className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
              Export to Excel
            </button>
          </div>
        </div>
      </nav>

      <div className="min-w-0 flex-1">
      {/* Receipts */}
      <div id="more-panel-receipts" role="tabpanel" aria-labelledby="more-tab-receipts" hidden={tab !== 'receipts'} className="space-y-4">
        <PanelHeader title="Payment & disbursement receipts" hint="Download, share or remove a receipt." />
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className={muted} aria-live="polite">
            Showing {Math.min(visibleReceipts, filteredTransactions.length)} of {filteredTransactions.length} receipts
          </p>
          <div className="relative sm:w-80">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <input
              type="search"
              value={receiptSearch}
              onChange={(e) => {
                onReceiptSearch(e.target.value);
                setVisibleReceipts(10);
              }}
              placeholder="Search client, receipt or loan"
              aria-label="Search receipts"
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-800 dark:bg-slate-900"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
            />
          </div>
        </div>

        {filteredTransactions.length === 0 ? (
          <EmptyState icon={Receipt} text="No receipts match your search." />
        ) : (
          <div className={`${card} overflow-x-auto`}>
            <table className="w-full text-sm">
              <caption className="sr-only">Payment and disbursement receipts</caption>
              <thead className="border-b border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-800/40">
                <tr>
                  <th scope="col" className={`${th} hidden md:table-cell`}>Receipt</th>
                  <th scope="col" className={`${th} hidden md:table-cell`}>Date</th>
                  <th scope="col" className={th}>Client / loan</th>
                  <th scope="col" className={`${th} hidden lg:table-cell`}>Type</th>
                  <th scope="col" className={`${th} text-right`}>Amount</th>
                  <th scope="col" className={`${th} text-right`}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredTransactions.slice(0, visibleReceipts).map((tx) => (
                  <tr key={tx.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="hidden whitespace-nowrap px-4 py-3 font-mono text-xs text-slate-600 md:table-cell dark:text-slate-300">
                      {tx.receipt_no}
                    </td>
                    <td className="hidden whitespace-nowrap px-4 py-3 text-xs tabular-nums text-slate-600 md:table-cell dark:text-slate-300">
                      {formatPlainDate(tx.tx_date)}
                    </td>
                    <td className="min-w-[12rem] px-4 py-3">
                      <div className="truncate font-medium text-slate-900 dark:text-white">{tx.client_name}</div>
                      <div className={`truncate ${muted}`}>
                        <span className="font-mono">{tx.loan_code}</span>
                        <span className="md:hidden">
                          {' '}
                          · {tx.receipt_no} · {formatPlainDate(tx.tx_date)}
                        </span>
                      </div>
                    </td>
                    <td className="hidden whitespace-nowrap px-4 py-3 lg:table-cell">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                          tx.tx_type === 'DISBURSEMENT'
                            ? 'bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300'
                            : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                        }`}
                      >
                        {tx.tx_type.charAt(0) + tx.tx_type.slice(1).toLowerCase()}
                      </span>
                      <span className={`ml-2 ${muted}`}>{tx.payment_mode.replace('_', ' ')}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <div className="font-semibold tabular-nums text-slate-900 dark:text-white">{formatMoney(tx.total_amount, currency)}</div>
                      {tx.tx_type === 'REPAYMENT' && (
                        <div className={`hidden tabular-nums sm:block ${muted}`}>
                          Int {formatMoney(tx.interest_component, currency)} · Prin {formatMoney(tx.principal_component, currency)}
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-3 pl-2 pr-3 text-right">
                      <div className="inline-flex items-center">
                        <button
                          type="button"
                          title="Download PDF"
                          aria-label={`Download PDF for ${tx.receipt_no}`}
                          onClick={() => generatePaymentReceiptPdf(tx, loansMap.get(tx.loan_id), data.settings, 'download')}
                          className={iconBtn}
                        >
                          <Download className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          title="Share"
                          aria-label={`Share ${tx.receipt_no}`}
                          onClick={() => generatePaymentReceiptPdf(tx, loansMap.get(tx.loan_id), data.settings, 'share')}
                          className={iconBtn}
                        >
                          <Share2 className="h-4 w-4" />
                        </button>
                        {tx.tx_type !== 'DISBURSEMENT' ? (
                          <button
                            type="button"
                            title="Delete"
                            aria-label={`Delete receipt ${tx.receipt_no}`}
                            onClick={async () => {
                              await api.deleteTransaction(tx.id);
                              pushToast(`Deleted transaction ${tx.receipt_no}`, 'info');
                              onRefresh();
                            }}
                            className={`${iconBtn} hover:!bg-red-50 hover:!text-red-600 dark:hover:!bg-red-950/50`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        ) : (
                          <span className="inline-block w-9" aria-hidden />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {filteredTransactions.length > visibleReceipts && (
          <button type="button" onClick={() => setVisibleReceipts((n) => n + 10)} className={`${outlineBtn} w-full justify-center`}>
            Show more ({filteredTransactions.length - visibleReceipts} left)
          </button>
        )}
      </div>

      {/* Settings: one form, one save handler */}
      <form
        id="more-panel-settings"
        role="tabpanel"
        aria-labelledby="more-tab-settings"
        hidden={tab !== 'settings'}
        onSubmit={onSaveSettings}
        method="POST"
        action="/api/settings"
        className="space-y-4"
      >
        <PanelHeader title="Settings" hint="Lender profile, preferences and credit policy." />
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
          <Card icon={Building2} heading="Lender profile & preferences" hint="Shown on PDF receipts and used for reminders.">
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
              <div className="lf-field">
                <label htmlFor="set-biz" className="lf-label">Business name</label>
                <input id="set-biz" name="business_name" type="text" required defaultValue={s.business_name} className="lf-input" />
              </div>
              <div className="lf-field">
                <label htmlFor="set-lender" className="lf-label">Lender full name</label>
                <input id="set-lender" name="lender_name" type="text" autoComplete="name" required defaultValue={s.lender_name} className="lf-input" />
              </div>
              <div className="lf-field">
                <label htmlFor="set-phone" className="lf-label">Contact phone</label>
                <input id="set-phone" name="lender_phone" type="tel" inputMode="tel" autoComplete="tel" defaultValue={s.lender_phone} className="lf-input" />
              </div>
              <div className="lf-field">
                <label htmlFor="set-days" className="lf-label">Upcoming reminder window</label>
                <span className="lf-hint">Days ahead to show upcoming dues</span>
                <input id="set-days" name="upcoming_reminder_days" type="text" inputMode="numeric" pattern="[0-9]+" required defaultValue={s.upcoming_reminder_days || '7'} className="lf-input" />
              </div>
            </div>
            <fieldset className="lf-field">
              <legend className="lf-label">Currency</legend>
              <div className="grid grid-cols-4 gap-2">
                {['₹', '$', '€', '£'].map((sym) => (
                  <label
                    key={sym}
                    className="flex cursor-pointer items-center justify-center rounded-lg border border-slate-200 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50 has-[:checked]:border-emerald-600 has-[:checked]:bg-emerald-50 has-[:checked]:text-emerald-700 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-emerald-500 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 dark:has-[:checked]:bg-emerald-950/50 dark:has-[:checked]:text-emerald-300"
                  >
                    <input type="radio" name="currency_symbol" value={sym} defaultChecked={(s.currency_symbol || '₹') === sym} className="visually-hidden" />
                    {sym}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="lf-field !mb-0">
              <label htmlFor="set-api-url" className="lf-label">Custom API server URL</label>
              <span className="lf-hint">
                Optional. Leave empty on web. For the Android APK, enter your server URL (e.g. {data.lan_urls[0]?.api_url || 'http://192.168.1.10:4050'}).
              </span>
              <input id="set-api-url" name="custom_api_url" type="url" defaultValue={getApiBaseUrl()} placeholder="Default (same origin /api)" className="lf-input" autoCorrect="off" autoCapitalize="off" spellCheck={false} />
            </div>
          </Card>

          <Card icon={Percent} heading="Credit policy & CIBIL configuration" hint="Enforced by the eligibility check before new loans.">
            <div className="space-y-5">
              {[
                { heading: 'Unsecured loans', fields: unsecuredFields },
                { heading: 'Property loan LTV', fields: ltvFields },
              ].map((group) => (
                <fieldset key={group.heading}>
                  <legend className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-200">{group.heading}</legend>
                  <div className="grid grid-cols-2 gap-3">
                    {group.fields.map((f) => (
                      <div key={f.id} className="lf-field !mb-0">
                        <label htmlFor={f.id} className={smallLabel}>{f.label}</label>
                        <input
                          id={f.id}
                          name={f.name}
                          type="text"
                          inputMode="numeric"
                          pattern={f.name === 'cibil_min_unsecured' ? '[0-9]+' : undefined}
                          defaultValue={f.value}
                          className="lf-input tabular-nums"
                        />
                      </div>
                    ))}
                  </div>
                </fieldset>
              ))}
              <fieldset>
                <legend className="text-xs font-semibold text-slate-700 dark:text-slate-200">Live CIBIL integration</legend>
                <p className={`mb-2 ${muted}`}>Optional. Leave blank to use the built-in sandbox bureau.</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="lf-field !mb-0">
                    <label htmlFor="set-cibil-url" className={smallLabel}>Bureau API webhook URL</label>
                    <input id="set-cibil-url" name="cibil_live_api_url" type="url" defaultValue={s.cibil_live_api_url || ''} placeholder="https://" className="lf-input text-sm" autoCorrect="off" autoCapitalize="off" spellCheck={false} />
                  </div>
                  <div className="lf-field !mb-0">
                    <label htmlFor="set-cibil-key" className={smallLabel}>API bearer key</label>
                    <input id="set-cibil-key" name="cibil_live_api_key" type="password" defaultValue={s.cibil_live_api_key || ''} placeholder="Optional token" className="lf-input text-sm" autoCorrect="off" autoCapitalize="off" spellCheck={false} />
                  </div>
                </div>
              </fieldset>
            </div>
          </Card>
        </div>

        <div className={`${card} flex items-center justify-between gap-3 px-4 py-3`}>
          <p className={muted}>Saves your profile, preferences and credit policy together.</p>
          <button
            type="submit"
            disabled={submitting}
            className={`inline-flex min-h-9 shrink-0 items-center rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 ${focusRing}`}
          >
            {submitting ? 'Saving…' : 'Save settings'}
          </button>
        </div>
      </form>

      {/* Data & app */}
      <div id="more-panel-data" role="tabpanel" aria-labelledby="more-tab-data" hidden={tab !== 'data'} className="space-y-4">
        <PanelHeader title="Data & app" hint="Android app, exports and demo data." />
        <div className={`${card} flex items-center gap-3 p-4`}>
          <span className={iconBox} aria-hidden>
            <ShieldCheck className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className={muted}>Signed in as</div>
            <div className="truncate text-sm font-semibold text-slate-900 dark:text-white">{username}</div>
          </div>
          <button type="button" onClick={onLogout} className={outlineBtn}>
            <LogOut className="h-3.5 w-3.5" aria-hidden /> Logout
          </button>
        </div>
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <Card icon={Smartphone} heading="Android app & web sync" hint="Open the URL in Chrome on your phone, then tap Add to Home screen.">
            {data.lan_urls.length > 0 ? (
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {data.lan_urls.map((u) => (
                  <li key={u.ip} className="flex items-center gap-3 py-1 pl-3 pr-1">
                    <code className="min-w-0 flex-1 truncate font-mono text-sm text-emerald-700 dark:text-emerald-400">{u.dev_web_url}</code>
                    <button type="button" title="Copy" aria-label={`Copy Android URL for ${u.ip}`} onClick={() => copyUrl(u.dev_web_url)} className={iconBtn}>
                      <Copy className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={muted}>No Wi-Fi address found. Connect this computer to a network.</p>
            )}
            <p className={`mt-3 ${muted}`}>
              Native APK: the Capacitor project is in <code className="font-mono">client/android/</code> (run{' '}
              <code className="font-mono">npm run android:open</code>). Set the server URL under Settings.
            </p>
          </Card>

          <Card icon={Database} heading="Database & demo data" hint="Both actions ask for confirmation first.">
            <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              <div className="flex items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-slate-900 dark:text-white">Reload sample portfolio</div>
                  <div className={muted}>Demo clients and loans to test reminders, ledgers, receipts and exports</div>
                </div>
                <button type="button" onClick={() => onConfirmReset('DEMO')} className={outlineBtn}>
                  Reload
                </button>
              </div>
              <div className="flex items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-red-600 dark:text-red-400">Clear all data</div>
                  <div className={muted}>Start fresh to record your real loans</div>
                </div>
                <button
                  type="button"
                  onClick={() => onConfirmReset('CLEAR')}
                  className={`inline-flex min-h-9 shrink-0 items-center rounded-lg border border-red-300 px-3 text-xs font-semibold text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950/50 ${focusRing}`}
                >
                  Clear
                </button>
              </div>
            </div>
          </Card>
        </div>

        <button type="button" onClick={exportExcel} className={`${card} group flex w-full items-center gap-3 p-4 text-left hover:border-emerald-300 dark:hover:border-emerald-800 ${focusRing}`}>
          <span className={iconBox} aria-hidden>
            <FileSpreadsheet className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-slate-900 dark:text-white">Portfolio export</span>
            <span className={`block ${muted}`}>Excel workbook with client balances, loans register, transactions ledger and reminders</span>
          </span>
          <Download className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-emerald-600" aria-hidden />
        </button>
      </div>
      </div>
    </div>
  );
};
