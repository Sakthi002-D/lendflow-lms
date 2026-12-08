import React, { useEffect, useRef, useState } from 'react';
import type { ClientSummary } from '../types';
import { clientChecks } from '../contact';

interface Props {
  initialPhone: string;
  initialPan: string;
  clients: ClientSummary[];
  editingId?: number | null;
  onOpenClient: (id: number) => void;
  gridClass?: string;
}

/**
 * Phone + PAN fields shared by both client forms.
 * Bad phone, bad PAN and a duplicate PAN block the submit (native validity);
 * a shared phone only warns, and "Save anyway" submits with the form flagged.
 */
export const ClientContactFields: React.FC<Props> = ({ initialPhone, initialPan, clients, editingId, onOpenClient, gridClass = 'grid grid-cols-1 md:grid-cols-2 gap-4' }) => {
  const [phone, setPhone] = useState(initialPhone);
  const [pan, setPan] = useState(initialPan.toUpperCase());
  const phoneRef = useRef<HTMLInputElement | null>(null);
  const panRef = useRef<HTMLInputElement | null>(null);
  const chk = clientChecks(phone, pan, clients, editingId);
  const panMsg = chk.panError || (chk.panOwner ? 'This PAN already belongs to another client.' : '');

  // Keep the browser's validity in step so :user-invalid styling and submit blocking work.
  useEffect(() => {
    phoneRef.current?.setCustomValidity(chk.phoneError);
    panRef.current?.setCustomValidity(panMsg);
  }, [chk.phoneError, panMsg]);

  const link = 'font-semibold underline underline-offset-2 hover:text-slate-900 dark:hover:text-white';

  return (
    <>
      <div className={gridClass}>
        <div className="lf-field">
          <label htmlFor="client-phone" className="lf-label">Mobile / Phone Number *</label>
          <input ref={phoneRef} id="client-phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} className="lf-input" />
          <div className="lf-error-msg">{chk.phoneError || 'Phone number is required.'}</div>
        </div>
        <div className="lf-field">
          <label htmlFor="client-pan" className="lf-label">PAN number</label>
          <input
            ref={panRef}
            id="client-pan"
            name="pan_number"
            type="text"
            maxLength={10}
            value={pan}
            onChange={(e) => setPan(e.target.value.toUpperCase().replace(/\s+/g, ''))}
            placeholder="ABCPS4412K"
            autoCorrect="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="lf-input font-mono uppercase"
          />
          <div className="lf-error-msg">
            {chk.panOwner && !chk.panError ? (
              <>
                This PAN already belongs to{' '}
                <button type="button" className={link} onClick={() => onOpenClient(chk.panOwner!.id)}>
                  {chk.panOwner.full_name} ({chk.panOwner.code})
                </button>
              </>
            ) : (
              chk.panError || 'Enter a valid 10-character Indian PAN (e.g. ABCPS4412K).'
            )}
          </div>
        </div>
      </div>

      {/* Same phone is allowed (family members), but ask first */}
      {chk.phoneOwner && (
        <div id="client-phone-dup" tabIndex={-1} className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#FFBB00] bg-[#FFBB00]/10 px-3 py-2 text-sm text-slate-800 dark:text-slate-100">
          <span className="min-w-0">
            This phone is also used by{' '}
            <button type="button" className={link} onClick={() => onOpenClient(chk.phoneOwner!.id)}>
              {chk.phoneOwner.full_name} ({chk.phoneOwner.code})
            </button>
            .
          </span>
          <button
            type="button"
            onClick={(e) => {
              const form = e.currentTarget.form;
              if (!form) return;
              form.dataset.saveAnyway = '1';
              form.requestSubmit();
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:border-[#FFBB00] dark:border-slate-600 dark:bg-transparent dark:text-white"
          >
            Save anyway
          </button>
        </div>
      )}
    </>
  );
};
