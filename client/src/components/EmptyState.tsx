import React from 'react';
import { Plus } from 'lucide-react';

interface EmptyStateProps {
  title: string;
  hint?: string;
  actionLabel?: string;
  onAction?: () => void;
}

export const EmptyState: React.FC<EmptyStateProps> = ({ title, hint, actionLabel, onAction }) => (
  <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-6 py-14 text-center">
    <div className="text-sm font-medium text-slate-900 dark:text-white">{title}</div>
    {hint && <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{hint}</div>}
    {actionLabel && onAction && (
      <button
        type="button"
        onClick={onAction}
        className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
      >
        <Plus className="h-3.5 w-3.5" /> {actionLabel}
      </button>
    )}
  </div>
);