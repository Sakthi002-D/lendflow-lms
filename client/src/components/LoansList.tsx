
import React, { useEffect, useRef, useState } from 'react';
import { CalendarDays, MessageCircle, MoreVertical, Paperclip, Pencil, PlusCircle, User } from 'lucide-react';
import { loanMessage, normalizePhone, whatsappLink } from '../contact';
import type { ComputedLoan } from '../types';
import { formatMoney, formatPlainDate } from '../api';

interface LoansListProps {
  loans: ComputedLoan[];
  currency: string;
  onCollect: (loan: ComputedLoan) => void;
  onSchedule: (loan: ComputedLoan) => void;
  onDocs: (loan: ComputedLoan) => void;
  onTopUp: (loan: ComputedLoan) => void;
  onOpenClient: (clientId: number) => void;
  onEdit: (loan: ComputedLoan) => void;
  /** Business name used in the WhatsApp reminder. */
  business: string;
}

const DOT: Record<ComputedLoan['health_status'], string> = {
  OVERDUE: 'bg-red-500',
  DUE_TODAY: 'border-2 border-amber-500 bg-white dark:bg-slate-900',
  DUE_SOON: 'border-2 border-amber-500 bg-white dark:bg-slate-900',
  CURRENT: 'bg-slate-950 dark:bg-white',
  CLOSED: 'bg-slate-300 dark:bg-slate-600',
};

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500';

function statusLine(loan: ComputedLoan, currency: string): { text: string; alert: boolean } {
  switch (loan.health_status) {
    case 'CLOSED':
      return { text: loan.closed_date ? `Closed ${formatPlainDate(loan.closed_date)}` : 'Closed', alert: false };
    case 'OVERDUE':
      return {
        text: `${loan.max_days_overdue} days overdue · ${formatMoney(loan.accrued_interest_unpaid, currency)}`,
        alert: true,
      };
    case 'DUE_TODAY':
      return { text: `Due today · ${formatMoney(loan.next_due_amount, currency)}`, alert: false };
    default:
      return {
        text: loan.next_due_date ? `Next due ${formatPlainDate(loan.next_due_date)}` : 'Up to date',
        alert: false,
      };
  }
}

const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase() || 'LN';

const RowMenu: React.FC<{
  loan: ComputedLoan;
  onSchedule: LoansListProps['onSchedule'];
  onDocs: LoansListProps['onDocs'];
  onTopUp: LoansListProps['onTopUp'];
  onOpenClient: LoansListProps['onOpenClient'];
  onEdit: LoansListProps['onEdit'];
  business: string;
}> = ({ loan, onSchedule, onDocs, onTopUp, onOpenClient, onEdit, business }) => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const item =
    'flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none dark:text-slate-200 dark:hover:bg-slate-800 dark:focus-visible:bg-slate-800';
  const run = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  const docsCount = loan.documents_count ?? 0;

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`More actions for ${loan.loan_code}`}
        className={`grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 ${focusRing}`}
      >
        <MoreVertical className="h-4 w-4" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 z-20 mt-1 w-52 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900"
        >
          <button type="button" role="menuitem" className={item} onClick={run(() => onEdit(loan))}>
            <Pencil className="h-4 w-4 text-slate-400" /> Edit loan
          </button>
          <button type="button" role="menuitem" className={item} onClick={run(() => onSchedule(loan))}>
            <CalendarDays className="h-4 w-4 text-slate-400" /> Interest schedule
          </button>
          <button type="button" role="menuitem" className={item} onClick={run(() => onDocs(loan))}>
            <Paperclip className="h-4 w-4 text-slate-400" /> Documents{docsCount > 0 ? ` (${docsCount})` : ''}
          </button>
          {loan.status === 'ACTIVE' && (
            <button type="button" role="menuitem" className={item} onClick={run(() => onTopUp(loan))}>
              <PlusCircle className="h-4 w-4 text-slate-400" /> Top-up principal
            </button>
          )}
          {/* WhatsApp reminder (disabled when the phone number is not valid) */}
          {(() => {
            const phone = normalizePhone(loan.client_phone);
            return phone && loan.status === 'ACTIVE' ? (
              <a role="menuitem" className={item} href={whatsappLink(phone, loanMessage(loan, business))} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}>
                <MessageCircle className="h-4 w-4 text-slate-400" /> WhatsApp reminder
              </a>
            ) : (
              <button type="button" role="menuitem" disabled title={phone ? 'Loan is closed' : 'No valid phone number'} className={`${item} cursor-not-allowed opacity-40`}>
                <MessageCircle className="h-4 w-4 text-slate-400" /> WhatsApp reminder
              </button>
            );
          })()}
          <button type="button" role="menuitem" className={item} onClick={run(() => onOpenClient(loan.client_id))}>
            <User className="h-4 w-4 text-slate-400" /> Open client
          </button>
        </div>
      )}
    </div>
  );
};

export const LoansList: React.FC<LoansListProps> = ({
  loans,
  currency,
  onCollect,
  onSchedule,
  onDocs,
  onTopUp,
  onOpenClient,
  onEdit,
  business,
}) => (
  <div className="lf-card">
    {/* Column labels */}
    <div className="hidden items-center gap-3 border-b border-slate-200 bg-slate-50/70 px-4 py-2.5 text-xs font-medium text-slate-500 sm:flex dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
      <span className="flex-1">
        Loan <span className="font-normal text-slate-400">· {loans.length}</span>
      </span>
      <span className="hidden w-28 text-right md:block">Disbursed</span>
      <span className="w-48 text-right">Outstanding</span>
      <span className="w-[108px]" aria-hidden />
    </div>

    <ul className="divide-y divide-slate-100 dark:divide-slate-800">
      {loans.map((loan) => {
        const status = statusLine(loan, currency);
        const closed = loan.status !== 'ACTIVE';
        return (
          <li key={loan.id} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50 dark:hover:bg-white/[0.03]">
            <span
              className={`lf-avatar ${closed ? 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400' : ''}`}
              aria-hidden
            >
              {initials(loan.client_name || '')}
              <span
                className={`absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-slate-900 ${DOT[loan.health_status]}`}
              />
            </span>

            <button
              type="button"
              onClick={() => onSchedule(loan)}
              title="View interest schedule"
              className={`min-w-0 flex-1 rounded text-left ${focusRing}`}
            >
              <div className="flex items-center gap-2">
                <span className={`truncate text-sm font-medium ${closed ? 'text-slate-500 dark:text-slate-400' : 'text-slate-900 dark:text-white'}`}>
                  {loan.client_name}
                </span>
                {loan.loan_category === 'SECURED' && (
                  <span className="shrink-0 rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium leading-none text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                    Secured
                  </span>
                )}
              </div>
              <div className="truncate text-xs tabular-nums text-slate-500 dark:text-slate-400">
                <span className="font-mono">{loan.loan_code}</span> · {loan.monthly_interest_rate}% / month ·{' '}
                {loan.interest_type === 'REDUCING' ? 'Reducing' : 'Fixed'}
              </div>
            </button>

            <div className="hidden w-28 shrink-0 text-right text-sm tabular-nums text-slate-500 md:block dark:text-slate-400">
              {formatMoney(loan.principal_disbursed, currency)}
            </div>

            <div className="w-auto shrink-0 text-right sm:w-48">
              <div className={`text-sm font-semibold tabular-nums ${closed ? 'text-slate-500 dark:text-slate-400' : 'text-slate-900 dark:text-white'}`}>
                {formatMoney(loan.principal_outstanding, currency)}
              </div>
              <div
                className={`truncate text-xs tabular-nums ${
                  status.alert ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {status.text}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {loan.status === 'ACTIVE' ? (
                <button
                  type="button"
                  onClick={() => onCollect(loan)}
                  aria-label={`Collect payment for ${loan.loan_code}`}
                  className={`h-8 rounded-lg px-3 bg-emerald-600 text-xs font-semibold text-black hover:bg-emerald-700 ${focusRing}`}
                >
                  Collect
                </button>
              ) : (
                <span className="w-[66px]" aria-hidden />
              )}
              <RowMenu loan={loan} onSchedule={onSchedule} onDocs={onDocs} onTopUp={onTopUp} onOpenClient={onOpenClient} onEdit={onEdit} business={business} />
            </div>
          </li>
        );
      })}
    </ul>
  </div>
);
