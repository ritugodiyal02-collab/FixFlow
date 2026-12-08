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
      className="rounded-xl border border-slate-200 bg-white overflow-hidden"
    >
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left group"
        >
          <div className="min-w-0 flex flex-wrap items-center gap-x-3 gap-y-1">
            <h3 className="text-sm font-semibold text-slate-900 group-hover:text-blue-700 transition-colors whitespace-nowrap">
              {title}
            </h3>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
              {summary}
            </div>
          </div>

          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 group-hover:bg-slate-100 group-hover:text-slate-700 transition-colors">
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
        <div className="border-t border-slate-100 px-4 py-4">
          {children}
        </div>
      )}
    </section>
  );
}
