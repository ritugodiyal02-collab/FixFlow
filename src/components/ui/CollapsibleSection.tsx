import { ChevronDown, ChevronUp } from 'lucide-react';
import type { ReactNode } from 'react';

interface CollapsibleSectionProps {
  id?: string;
  title: string;
  summary: ReactNode;
  open: boolean;
  onToggle: () => void;
  headerAction?: ReactNode;
  children: ReactNode;
}

/**
 * Compact single-elevation collapsible section that keeps key operational
 * status indicators visible even while collapsed.
 */
export function CollapsibleSection({
  id,
  title,
  summary,
  open,
  onToggle,
  headerAction,
  children,
}: CollapsibleSectionProps) {
  return (
    <section
      id={id}
      className="rounded-2xl border border-border-base bg-card-bg overflow-hidden shadow-xs hover:border-emerald-200 transition-colors"
    >
      <div className="flex items-center justify-between gap-3 px-5 py-4">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left group"
        >
          <div className="min-w-0 flex flex-wrap items-center gap-x-4 gap-y-1">
            <h3 className="text-xs font-black uppercase tracking-[0.15em] text-slate-900 group-hover:text-primary-emerald transition-colors whitespace-nowrap">
              {title}
            </h3>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 font-medium italic">
              {summary}
            </div>
          </div>

          <span className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-all ${open ? 'bg-emerald-600 text-white shadow-emerald-100 shadow-lg' : 'bg-panel-bg text-slate-400 group-hover:bg-emerald-50 group-hover:text-emerald-600'}`}>
            {open ? (
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            )}
          </span>
        </button>

        {headerAction && <div className="shrink-0">{headerAction}</div>}
      </div>

      {open && (
        <div className="border-t border-slate-50 px-5 py-6 bg-white animate-in slide-in-from-top-1 duration-200">
          {children}
        </div>
      )}
    </section>
  );
}
