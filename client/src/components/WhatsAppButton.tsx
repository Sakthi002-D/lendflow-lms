import React from 'react';
import { MessageCircle } from 'lucide-react';
import { normalizePhone, whatsappLink } from '../contact';

// Secondary (outlined) button that opens WhatsApp with a ready-made reminder.
// A plain link works on the web and in the Android app (the system hands wa.me to WhatsApp).
export const WhatsAppButton: React.FC<{ phone?: string | null; message: string; iconOnly?: boolean; className?: string }> = ({
  phone,
  message,
  iconOnly = false,
  className = '',
}) => {
  const number = normalizePhone(phone);
  const base =
    'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 ' +
    'hover:border-[#FFBB00] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBB00] dark:border-slate-600 dark:bg-transparent dark:text-white';
  const label = <><MessageCircle className="h-3.5 w-3.5" aria-hidden />{!iconOnly && <span>WhatsApp</span>}</>;

  if (!number) {
    return (
      <button type="button" disabled title="No valid phone number" aria-label="WhatsApp (no valid phone number)" className={`${base} cursor-not-allowed opacity-40 ${className}`}>
        {label}
      </button>
    );
  }
  return (
    <a href={whatsappLink(number, message)} target="_blank" rel="noopener noreferrer" title="Send a WhatsApp reminder" aria-label="Send a WhatsApp reminder" className={`${base} ${className}`}>
      {label}
    </a>
  );
};
