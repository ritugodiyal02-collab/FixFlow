import {
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Loader2,
  PackageSearch,
  ShoppingCart,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { LiveActivityCategory, LiveActivityStatus } from '@/src/hooks/useGeminiLiveSession';
import type { AgentActivityRecord } from '@/src/utils/technicianWorkflow';
import { formatDateTime } from '@/src/utils/format';

interface AgentActivityCardProps {
  activities: AgentActivityRecord[];
  isRefreshing?: boolean;
}

type ActivityFilter = 'all' | 'visit_reporting' | 'inventory_check' | 'purchase_request';

const FILTER_TABS: readonly { value: ActivityFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'visit_reporting', label: 'Visits' },
  { value: 'inventory_check', label: 'Stock' },
  { value: 'purchase_request', label: 'PRs' },
];

function CategoryIcon({ category }: { category: LiveActivityCategory }) {
  const iconClass = 'h-3.5 w-3.5 text-emerald-600 shrink-0';
  switch (category) {
    case 'visit_reporting':
      return <ClipboardCheck className={iconClass} aria-hidden="true" />;
    case 'inventory_check':
      return <PackageSearch className={iconClass} aria-hidden="true" />;
    case 'purchase_request':
      return <ShoppingCart className={iconClass} aria-hidden="true" />;
    default:
      return <Wrench className={iconClass} aria-hidden="true" />;
  }
}

function ActivityStatusLabel({ status }: { status: LiveActivityStatus }) {
  switch (status) {
    case 'completed':
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 uppercase tracking-tighter">
          <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Done</span>
        </span>
      );
    case 'in_progress':
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700 uppercase tracking-tighter">
          <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
          <span>Active</span>
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-red-700 uppercase tracking-tighter">
          <XCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Failed</span>
        </span>
      );
    case 'pending':
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-400 uppercase tracking-tighter">
          <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Wait</span>
        </span>
      );
  }
}

export function AgentActivityCard({ activities, isRefreshing = false }: AgentActivityCardProps) {
  const [filter, setFilter] = useState<ActivityFilter>('all');

  const filtered = useMemo(() => {
    if (filter === 'all') {
      return activities;
    }
    return activities.filter((item) => item.category === filter);
  }, [activities, filter]);

  return (
    <section
      aria-label="Agent activity"
      className="rounded-2xl border border-border-base bg-card-bg p-5 space-y-4 shadow-sm"
    >
      <div className="flex items-center justify-between gap-2 px-1">
        <h2 className="text-xs font-bold uppercase tracking-widest text-slate-400">Activity Log</h2>
        <span className="font-mono text-[10px] font-bold text-slate-400 tabular-nums whitespace-nowrap">
          {isRefreshing ? 'Syncing...' : `${activities.length} EVENTS`}
        </span>
      </div>

      <div
        role="tablist"
        aria-label="Filter agent activity"
        className="flex items-center gap-0.5 rounded-xl bg-panel-bg p-1 border border-border-base shadow-inner"
      >
        {FILTER_TABS.map((tab) => {
          const active = filter === tab.value;
          return (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setFilter(tab.value)}
              className={`min-h-[28px] flex-1 rounded-lg px-2 py-0.5 text-[10px] font-bold uppercase tracking-tighter transition-all duration-200 ${
                active
                  ? 'bg-white text-emerald-700 shadow-sm border border-emerald-100'
                  : 'text-slate-500 hover:text-emerald-600 hover:bg-white/50'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {filtered.length === 0 ? (
        <div className="border-t border-slate-50 pt-6 pb-2 text-center">
           <p className="text-xs text-slate-400 font-medium italic">
            No activity found.
          </p>
        </div>
      ) : (
        <ol className="max-h-[240px] overflow-y-auto divide-y divide-slate-50 border-t border-slate-50 pt-2 custom-scrollbar">
          {filtered.map((item) => (
            <li key={item.id} className="py-3 first:pt-2 last:pb-0 space-y-1 group">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <CategoryIcon category={item.category} />
                  <span className="text-xs font-bold text-slate-900 truncate group-hover:text-emerald-700 transition-colors">
                    {item.title}
                  </span>
                </div>
                <ActivityStatusLabel status={item.status} />
              </div>

              <p className="text-[11px] text-slate-500 leading-relaxed font-medium pl-5.5">
                {item.summary}
              </p>

              <div className="flex flex-wrap items-center gap-x-2 pl-5.5 text-[9px] font-bold uppercase tracking-widest text-slate-300">
                <span>{item.channelLabel}</span>
                <span aria-hidden="true" className="opacity-50">·</span>
                <time className="font-mono tabular-nums">{formatDateTime(item.timestampIso).split('·')[1]}</time>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
