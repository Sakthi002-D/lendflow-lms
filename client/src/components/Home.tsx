import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BellOff,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Plus,
  Receipt,
  ShieldCheck,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import type { BootstrapData, ClientSummary, ComputedLoan, ReminderItem } from '../types';
import { formatMoney, formatPlainDate } from '../api';

interface HomeProps {
  data: BootstrapData;
  currency: string;
  loansMap: Map<number, ComputedLoan>;
  onCollect: (loan: ComputedLoan) => void;
  onSnooze: (reminder: ReminderItem) => void;
  onNewLoan: () => void;
  onOpenClient: (clientId: number) => void;
  onViewAllClients: () => void;
  onOpenReminders?: () => void;
  onOpenEligibility?: () => void;
}

const card = 'rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900';
const muted = 'text-xs text-slate-500 dark:text-slate-400';
const sectionTitle = 'text-sm font-semibold text-slate-900 dark:text-white';
// Visible keyboard focus on every interactive element
const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-slate-900';
const link = `inline-flex items-center gap-0.5 rounded text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-400 ${focusRing}`;
const primaryBtn = `inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700 ${focusRing}`;
const rowHover = 'hover:bg-slate-50 dark:hover:bg-slate-800/50';

function Stat({
  label,
  value,
  hint,
  icon: Icon,
  featured,
}: {
  label: string;
  value: string;
  hint: string;
  icon: React.ElementType;
  featured?: boolean;
}) {
  return (
    <div
      className={`min-w-0 rounded-xl border p-4 motion-safe:transition-colors ${
        featured
          ? 'dark border-black bg-black dark:border-emerald-900 dark:bg-gradient-to-br dark:from-emerald-950/50 dark:to-slate-900'
          : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className={featured ? 'text-xs font-medium text-emerald-800 dark:text-emerald-300' : muted}>{label}</span>
        <span
          aria-hidden
          className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${
            featured
              ? 'bg-emerald-600 text-white'
              : 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400'
          }`}
        >
          <Icon className="h-4 w-4" />
        </span>
      </div>
      <div className="mt-1 truncate text-xl font-semibold tabular-nums tracking-tight text-slate-900 sm:text-2xl dark:text-white">
        {value}
      </div>
      <div className={`mt-1 truncate ${muted}`} title={hint}>
        {hint}
      </div>
    </div>
  );
}

function DueRow({
  rem,
  loan,
  currency,
  onCollect,
  onSnooze,
}: {
  rem: ReminderItem;
  loan?: ComputedLoan;
  currency: string;
  onCollect: (loan: ComputedLoan) => void;
  onSnooze: (reminder: ReminderItem) => void;
}) {
  const overdue = rem.category === 'OVERDUE';
  const status =
    rem.category === 'OVERDUE'
      ? `${rem.days_overdue} days overdue`
      : rem.category === 'DUE_TODAY'
      ? 'Due today'
      : rem.category === 'MATURITY'
      ? 'Matures ' + formatPlainDate(rem.due_date)
      : `Due in ${rem.days_until_due} days`;
  const dot = overdue ? 'bg-red-500' : rem.category === 'DUE_TODAY' ? 'border-2 border-amber-500' : 'bg-slate-300 dark:bg-slate-600';

  return (
    <li className={`flex items-center gap-3 px-4 py-3 ${rowHover}`}>
      <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${dot}`} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-slate-900 dark:text-white">{rem.client_name}</div>
        <div className={`truncate text-xs ${overdue ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400'}`}>
          {status} · {rem.loan_code}
        </div>
      </div>
      <div className="shrink-0 text-right text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
        {formatMoney(rem.amount_due, currency)}
      </div>
      {loan && (
        <button
          type="button"
          onClick={() => onCollect(loan)}
          aria-label={`Collect ${formatMoney(rem.amount_due, currency)} from ${rem.client_name}`}
          className={`h-8 shrink-0 rounded-lg px-3 text-xs font-semibold text-slate-900 ring-1 ring-inset ring-emerald-500 hover:bg-emerald-500 dark:text-emerald-400 dark:hover:bg-emerald-500 dark:hover:text-black ${focusRing}`}
        >
          Collect
        </button>
      )}
      <button
        type="button"
        onClick={() => onSnooze(rem)}
        title="Snooze 3 days"
        aria-label={`Snooze ${rem.client_name} for 3 days`}
        className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 ${focusRing}`}
      >
        <BellOff className="h-4 w-4" />
      </button>
    </li>
  );
}

function ClientRow({
  client,
  share,
  currency,
  onOpen,
}: {
  client: ClientSummary;
  share: number;
  currency: string;
  onOpen: (clientId: number) => void;
}) {
  const initials = client.full_name
    .split(' ')
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(client.id)}
        className={`flex w-full items-center gap-3 px-4 py-3 text-left ${rowHover} ${focusRing} focus-visible:ring-inset`}
      >
        <span className="relative grid h-9 w-9 shrink-0 place-items-center rounded-full bg-emerald-50 text-xs font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
          {initials}
          {client.has_overdue && (
            <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-white dark:ring-slate-900">
              <span className="sr-only">Has overdue payments</span>
            </span>
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate text-sm font-medium text-slate-900 dark:text-white">{client.full_name}</span>
            <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
              {formatMoney(client.total_outstanding, currency)}
            </span>
          </div>
          <div className={`truncate tabular-nums ${muted}`}>
            Principal {formatMoney(client.principal_outstanding, currency)} + Interest{' '}
            {formatMoney(client.unpaid_interest, currency)}
          </div>
          {/* Share of the total book */}
          <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" aria-hidden>
            <div className="h-full rounded-full bg-emerald-500/70" style={{ width: `${Math.max(2, share)}%` }} />
          </div>
        </div>
        <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" aria-hidden />
      </button>
    </li>
  );
}

export const Home: React.FC<HomeProps> = ({
  data,
  currency,
  loansMap,
  onCollect,
  onSnooze,
  onNewLoan,
  onOpenClient,
  onViewAllClients,
  onOpenReminders,
  onOpenEligibility,
}) => {
  const k = data.portfolio_kpis;
  const [showUpcoming, setShowUpcoming] = useState(false);
  const [showAllDue, setShowAllDue] = useState(false);

  const { urgent, upcoming } = useMemo(() => {
    const live = data.reminders.filter((r) => r.log_status !== 'DISMISSED' && r.log_status !== 'SNOOZED');
    return {
      urgent: live.filter((r) => r.category === 'OVERDUE' || r.category === 'DUE_TODAY'),
      upcoming: live.filter((r) => r.category === 'UPCOMING' || r.category === 'MATURITY'),
    };
  }, [data.reminders]);

  const topClients = useMemo(
    () =>
      [...data.clients]
        .filter((c) => c.total_outstanding > 0)
        .sort((a, b) => b.total_outstanding - a.total_outstanding)
        .slice(0, 5),
    [data.clients]
  );
  const bookTotal = data.clients.reduce((sum, c) => sum + Math.max(0, c.total_outstanding), 0);

  const renderRow = (rem: ReminderItem) => (
    <DueRow
      key={rem.reminder_key}
      rem={rem}
      loan={loansMap.get(rem.loan_id)}
      currency={currency}
      onCollect={onCollect}
      onSnooze={onSnooze}
    />
  );

  const overdueCount = urgent.filter((r) => r.category === 'OVERDUE').length;
  const urgentTotal = urgent.reduce((sum, r) => sum + r.amount_due, 0);
  const DUE_PREVIEW = 6;
  const shownDue = showAllDue ? urgent : urgent.slice(0, DUE_PREVIEW);
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const firstName = (data.settings.lender_name || '').split(' ')[0];
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className="w-full space-y-6">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-xl font-semibold tracking-tight text-slate-900 dark:text-white">
            {greeting}
            {firstName ? `, ${firstName}` : ''}
          </h2>
          <p className={`mt-0.5 ${muted}`}>
            {today}
            {urgent.length > 0 && (
              <>
                {' · '}
                <span className={overdueCount > 0 ? 'font-medium text-red-600 dark:text-red-400' : ''}>
                  {urgent.length} to collect today
                </span>
              </>
            )}
          </p>
        </div>
        {/* The mobile top bar already has a New loan button */}
        <button type="button" onClick={onNewLoan} className={`${primaryBtn} hidden lg:inline-flex`}>
          <Plus className="h-3.5 w-3.5" aria-hidden /> New loan
        </button>
      </div>

      <section aria-label="Portfolio summary" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat
          featured
          icon={Wallet}
          label="Outstanding principal"
          value={formatMoney(k.total_principal_outstanding, currency)}
          hint={`Secured ${formatMoney(k.secured_principal_outstanding, currency)} / Unsecured ${formatMoney(
            k.unsecured_principal_outstanding,
            currency
          )}`}
        />
        <Stat
          icon={Clock}
          label="Unpaid interest"
          value={formatMoney(k.total_unpaid_interest, currency)}
          hint={`${k.overdue_count} overdue / ${k.due_today_count} due today`}
        />
        <Stat
          icon={Receipt}
          label="Total receivable"
          value={formatMoney(k.total_receivable, currency)}
          hint={`${k.active_loans_count} active loans`}
        />
        <Stat
          icon={TrendingUp}
          label="Interest earned"
          value={formatMoney(k.total_interest_earned, currency)}
          hint={`Expected this month: ${formatMoney(k.monthly_expected_interest_run_rate, currency)}`}
        />
      </section>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
        <section aria-labelledby="home-collect" className="min-w-0 lg:col-span-2">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h3 id="home-collect" className={`${sectionTitle} flex items-baseline gap-2`}>
              To collect
              {urgent.length > 0 && (
                <span className="text-xs font-normal tabular-nums text-slate-500 dark:text-slate-400">
                  {urgent.length} · {formatMoney(urgentTotal, currency)} due now
                </span>
              )}
            </h3>
            {onOpenReminders && (
              <button type="button" onClick={onOpenReminders} className={link}>
                View all <ChevronRight className="h-3.5 w-3.5" aria-hidden />
              </button>
            )}
          </div>

          <div className={`${card} overflow-hidden`}>
            {urgent.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
                <span className="grid h-10 w-10 place-items-center rounded-full bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
                  <CheckCircle2 className="h-5 w-5" aria-hidden />
                </span>
                <p className="text-sm font-medium text-slate-900 dark:text-white">All clear for today</p>
                <p className={muted}>No overdue or due-today payments.</p>
              </div>
            ) : (
              <>
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">{shownDue.map(renderRow)}</ul>
                {urgent.length > DUE_PREVIEW && (
                  <button
                    type="button"
                    onClick={() => setShowAllDue((s) => !s)}
                    aria-expanded={showAllDue}
                    className={`w-full border-t border-slate-100 px-4 py-2.5 text-xs font-medium text-emerald-700 dark:border-slate-800 dark:text-emerald-400 ${rowHover} ${focusRing} focus-visible:ring-inset`}
                  >
                    {showAllDue ? 'Show less' : `Show ${urgent.length - DUE_PREVIEW} more`}
                  </button>
                )}
              </>
            )}

            {upcoming.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setShowUpcoming((s) => !s)}
                  aria-expanded={showUpcoming}
                  aria-controls="home-upcoming"
                  className={`flex w-full items-center justify-between border-t border-slate-100 px-4 py-3 text-xs text-slate-500 hover:text-slate-800 dark:border-slate-800 dark:text-slate-400 dark:hover:text-slate-200 ${rowHover} ${focusRing} focus-visible:ring-inset`}
                >
                  <span>
                    {upcoming.length} more in the next {data.settings.upcoming_reminder_days || 7} days
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 motion-safe:transition-transform ${showUpcoming ? 'rotate-180' : ''}`}
                    aria-hidden
                  />
                </button>
                {showUpcoming && (
                  <ul
                    id="home-upcoming"
                    className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800"
                  >
                    {upcoming.map(renderRow)}
                  </ul>
                )}
              </>
            )}
          </div>
        </section>

        <div className="min-w-0 space-y-6">
        <section aria-labelledby="home-clients">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h3 id="home-clients" className={`${sectionTitle} flex items-baseline gap-2`}>
              Outstanding by client
              <span className="text-xs font-normal text-slate-500 dark:text-slate-400">Top {topClients.length}</span>
            </h3>
            <button type="button" onClick={onViewAllClients} className={link}>
              View all <ChevronRight className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
          <div className={`${card} overflow-hidden`}>
            {topClients.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
                <span className="grid h-10 w-10 place-items-center rounded-full bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                  <Users className="h-5 w-5" aria-hidden />
                </span>
                <p className={muted}>No outstanding balances.</p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {topClients.map((c) => (
                  <ClientRow
                    key={c.id}
                    client={c}
                    share={bookTotal > 0 ? (c.total_outstanding / bookTotal) * 100 : 0}
                    currency={currency}
                    onOpen={onOpenClient}
                  />
                ))}
              </ul>
            )}
          </div>
        </section>

        {onOpenEligibility && (
          <button
            type="button"
            onClick={onOpenEligibility}
            className={`${card} group flex w-full items-center gap-3 p-4 text-left hover:border-emerald-300 motion-safe:transition-colors dark:hover:border-emerald-800 ${focusRing}`}
          >
            <span
              aria-hidden
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400"
            >
              <ShieldCheck className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-slate-900 dark:text-white">Check CIBIL &amp; eligibility</span>
              <span className={`block ${muted}`}>Verify a PAN and see the safe lending limit.</span>
            </span>
            <ArrowRight className="h-4 w-4 shrink-0 text-slate-300 group-hover:text-emerald-600 dark:text-slate-600" aria-hidden />
          </button>
        )}
        </div>
      </div>
    </div>
  );
};
