import React, { useEffect, useRef } from 'react';
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';

export interface ToastMessage {
  id: string;
  tone: 'success' | 'error' | 'info';
  text: string;
}

interface ToastItemProps {
  toast: ToastMessage;
  index: number;
  onDismiss: (id: string) => void;
}

const ToastItem: React.FC<ToastItemProps> = ({ toast, index, onDismiss }) => {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = ref.current as any;
    if (el && typeof el.showPopover === 'function') {
      try {
        el.showPopover();
      } catch {
        // ignore if already open
      }
    }
    const timer = window.setTimeout(() => {
      if (el && typeof el.hidePopover === 'function') {
        try {
          el.hidePopover();
        } catch {
          // ignore
        }
      }
      onDismiss(toast.id);
    }, 4200);

    return () => window.clearTimeout(timer);
  }, [toast.id, onDismiss]);

  const toneStyles =
    toast.tone === 'success'
      ? 'bg-emerald-950 text-emerald-50 border-emerald-700'
      : toast.tone === 'error'
      ? 'bg-red-950 text-red-50 border-red-700'
      : 'bg-slate-900 text-slate-50 border-slate-700';

  return (
    <div
      ref={ref}
      id={`toast-${toast.id}`}
      className="lf-toast"
      style={{ marginBottom: `${index * 3.75}rem` }}
      {...({ popover: 'manual' } as any)}
    >
      <div
        role="status"
        aria-live="polite"
        className={`flex items-center gap-3 px-4 py-3 rounded-xl border shadow-xl ${toneStyles}`}
      >
        {toast.tone === 'success' ? (
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
        ) : toast.tone === 'error' ? (
          <AlertTriangle className="w-5 h-5 text-red-400 shrink-0" />
        ) : (
          <Info className="w-5 h-5 text-sky-400 shrink-0" />
        )}
        <span className="text-sm font-medium flex-1">{toast.text}</span>
        <button
          type="button"
          aria-label="Dismiss notification"
          onClick={() => onDismiss(toast.id)}
          {...({ popovertarget: `toast-${toast.id}`, popovertargetaction: 'hide' } as any)}
          className="p-1 rounded-lg opacity-80 hover:opacity-100 hover:bg-white/10"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

export const ToastStack: React.FC<{
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}> = ({ toasts, onDismiss }) => {
  return (
    <>
      {toasts.map((t, idx) => (
        <ToastItem key={t.id} toast={t} index={idx} onDismiss={onDismiss} />
      ))}
    </>
  );
};
