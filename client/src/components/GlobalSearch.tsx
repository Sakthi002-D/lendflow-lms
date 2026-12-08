import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, User, Landmark } from 'lucide-react';
import type { ClientSummary, ComputedLoan } from '../types';

// PAN is never shown in full: first 3 and last 1 characters only.
const maskPan = (p: string) => (p.length > 4 ? p.slice(0, 3) + '*'.repeat(p.length - 4) + p.slice(-1) : p);

type Hit = { kind: 'client'; client: ClientSummary } | { kind: 'loan'; loan: ComputedLoan };

interface Props {
  clients: ClientSummary[];
  loans: ComputedLoan[];
  onOpenClient: (id: number) => void;
  onOpenLoan: (loan: ComputedLoan) => void;
}

/** Top-bar search over the clients and loans already loaded in the app. Ctrl+K or "/" opens it. */
export const GlobalSearch: React.FC<Props> = ({ clients, loans, onOpenClient, onOpenLoan }) => {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const dialog = useRef<HTMLDialogElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);

  // Keyboard shortcuts: Ctrl/Cmd+K anywhere, "/" only when nothing is being typed into.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      const typing = !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen(true); }
      else if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); setOpen(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Native dialog keeps the panel above any other open dialog.
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) { d.showModal(); setQ(''); setActive(0); setTimeout(() => input.current?.focus(), 0); }
    if (!open && d.open) d.close();
  }, [open]);

  const hits = useMemo<Hit[]>(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    const digits = s.replace(/\D/g, '');
    const cs = clients
      .filter((c) =>
        c.full_name.toLowerCase().includes(s) ||
        c.code.toLowerCase().includes(s) ||
        (digits.length >= 3 && digits.length === s.replace(/[\s+\-]/g, '').length && (c.phone || '').replace(/\D/g, '').includes(digits)) ||
        (!!c.pan_number && c.pan_number.toLowerCase().startsWith(s)))
      .slice(0, 8)
      .map((client): Hit => ({ kind: 'client', client }));
    const ls = loans
      .filter((l) => l.loan_code.toLowerCase().includes(s) || (l.client_name || '').toLowerCase().includes(s))
      .slice(0, 8)
      .map((loan): Hit => ({ kind: 'loan', loan }));
    return [...cs, ...ls];
  }, [q, clients, loans]);

  const choose = (h: Hit | undefined) => {
    if (!h) return;
    setOpen(false);
    if (h.kind === 'client') onOpenClient(h.client.id);
    else onOpenLoan(h.loan);
  };

  const onInputKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, hits.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(hits[active]); }
  };

  const row = (h: Hit, i: number) => {
    const on = i === active;
    const cls = `flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm ${on ? 'bg-[#FFBB00]/25 dark:bg-[#FFBB00]/20' : 'hover:bg-slate-100 dark:hover:bg-slate-800'}`;
    const main = h.kind === 'client' ? h.client.full_name : h.loan.loan_code;
    const sub = h.kind === 'client'
      ? [h.client.code, h.client.phone, h.client.pan_number && `PAN ${maskPan(h.client.pan_number)}`].filter(Boolean).join(' · ')
      : [h.loan.client_name, h.loan.status].filter(Boolean).join(' · ');
    const Icon = h.kind === 'client' ? User : Landmark;
    return (
      <li key={`${h.kind}-${h.kind === 'client' ? h.client.id : h.loan.id}`} role="option" aria-selected={on}>
        <button type="button" className={cls} onMouseEnter={() => setActive(i)} onClick={() => choose(h)}>
          <Icon className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
          <span className="min-w-0">
            <span className="block truncate font-semibold text-slate-900 dark:text-white">{main}</span>
            <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{sub}</span>
          </span>
        </button>
      </li>
    );
  };

  const clientHits = hits.filter((h) => h.kind === 'client');
  const loanHits = hits.filter((h) => h.kind === 'loan');
  const heading = 'px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500';

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Search clients and loans"
        title="Search (Ctrl+K)"
        className="inline-flex items-center gap-2 rounded-xl border border-slate-200 p-2 text-sm text-slate-500 hover:border-[#FFBB00] dark:border-slate-700 dark:text-slate-300 md:w-56 md:px-3"
      >
        <Search className="h-4 w-4 shrink-0" />
        <span className="hidden flex-1 text-left md:inline">Search…</span>
        <kbd className="hidden rounded border border-slate-200 px-1 text-[10px] dark:border-slate-700 md:inline">Ctrl K</kbd>
      </button>

      <dialog
        ref={dialog}
        onCancel={(e) => { e.preventDefault(); setOpen(false); }}
        onClick={(e) => { if (e.target === dialog.current) setOpen(false); }}
        className="m-auto w-[calc(100%-1.5rem)] max-w-lg rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-black/40 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
      >
        <div className="flex items-center gap-2 border-b border-slate-200 px-3 dark:border-slate-700">
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input
            ref={input}
            value={q}
            onChange={(e) => { setQ(e.target.value); setActive(0); }}
            onKeyDown={onInputKey}
            placeholder="Name, client code, phone, loan code or PAN"
            aria-label="Search"
            className="w-full bg-transparent py-3 text-sm outline-none"
          />
        </div>
        <ul role="listbox" className="max-h-[60vh] overflow-y-auto p-2">
          {q.trim() && hits.length === 0 && <li className="px-3 py-6 text-center text-sm text-slate-500">No results</li>}
          {clientHits.length > 0 && <li className={heading}>Clients</li>}
          {clientHits.map((h) => row(h, hits.indexOf(h)))}
          {loanHits.length > 0 && <li className={heading}>Loans</li>}
          {loanHits.map((h) => row(h, hits.indexOf(h)))}
        </ul>
      </dialog>
    </>
  );
};
