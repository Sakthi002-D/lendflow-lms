// WhatsApp helpers shared by Home, Loans and the client page.
import type { ClientSummary, ComputedLoan, ReminderItem } from './types';
import { formatPlainDate } from './api';

/** Indian mobile number as 91XXXXXXXXXX, or null if it is not a valid one. */
export function normalizePhone(raw: string | null | undefined): string | null {
  let s = String(raw || '').trim().replace(/[\s\-().]/g, '');
  if (s.startsWith('+91')) s = s.slice(3);
  else if (s.startsWith('0')) s = s.replace(/^0+/, '');
  const d = s.replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(d)) return '91' + d;
  if (/^91[6-9]\d{9}$/.test(d)) return d;
  return null;
}

/** 10-digit local number for the client form check (same rules, without the 91). */
export function localMobile(raw: string | null | undefined): string | null {
  const n = normalizePhone(raw);
  return n ? n.slice(2) : null;
}

export const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

/** Client form checks. The client being edited (editingId) is never counted as a duplicate. */
export function clientChecks(phone: string, pan: string, clients: ClientSummary[], editingId?: number | null) {
  const others = clients.filter((c) => c.id !== editingId);
  const mobile = localMobile(phone);
  const p = pan.trim().toUpperCase();
  return {
    phoneError: !phone.trim() ? 'Phone number is required.' : mobile ? '' : 'Enter a 10-digit mobile number starting with 6, 7, 8 or 9.',
    panError: p && !PAN_RE.test(p) ? 'PAN must be 5 letters, 4 digits and 1 letter (e.g. ABCPS4412K).' : '',
    panOwner: p ? others.find((c) => (c.pan_number || '').toUpperCase() === p) || null : null,
    phoneOwner: mobile ? others.find((c) => localMobile(c.phone) === mobile) || null : null,
  };
}

export function whatsappLink(phone: string, text: string): string {
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}

export function reminderMessage(o: {
  clientName: string;
  business: string;
  amount: number;
  loanCode: string;
  dueDate: string | null;
  overdue: boolean;
}): string {
  const amt = Math.round(o.amount * 100) / 100;
  const rupees = amt.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const due = o.dueDate ? ` (due ${formatPlainDate(o.dueDate)})` : '';
  return (
    `Hello ${o.clientName}, this is a reminder from ${o.business}: ₹${rupees} ${o.overdue ? 'was' : 'is'} due on loan ` +
    `${o.loanCode}${due}. Please pay at your earliest convenience. Thank you.`
  );
}

/** Message for a loan: overdue loans ask for the unpaid interest, others for the next instalment. */
export function loanMessage(loan: ComputedLoan, business: string): string {
  const overdue = loan.health_status === 'OVERDUE';
  return reminderMessage({
    clientName: loan.client_name || 'Sir/Madam',
    business,
    amount: overdue && loan.accrued_interest_unpaid > 0 ? loan.accrued_interest_unpaid : loan.next_due_amount,
    loanCode: loan.loan_code,
    dueDate: loan.next_due_date,
    overdue,
  });
}

/** Message for the client page: the active loan due soonest, or a plain hello if nothing is due. */
export function clientMessage(clientName: string, loans: ComputedLoan[], business: string): string {
  const due = loans
    .filter((l) => l.status === 'ACTIVE' && l.next_due_date)
    .sort((a, b) => String(a.next_due_date).localeCompare(String(b.next_due_date)))[0];
  if (!due) return `Hello ${clientName}, this is ${business}. Thank you.`;
  return loanMessage({ ...due, client_name: clientName }, business);
}

export function reminderItemMessage(r: ReminderItem, business: string): string {
  return reminderMessage({
    clientName: r.client_name,
    business,
    amount: r.amount_due,
    loanCode: r.loan_code,
    dueDate: r.due_date,
    overdue: r.category === 'OVERDUE',
  });
}
