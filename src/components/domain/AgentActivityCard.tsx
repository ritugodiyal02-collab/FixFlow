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
  const iconClass = 'h-3.5 w-3.5 text-slate-500 shrink-0';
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
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 whitespace-nowrap">
          <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Done</span>
        </span>
      );
    case 'in_progress':
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 whitespace-nowrap">
          <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
          <span>Active</span>
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-red-700 whitespace-nowrap">
          <XCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Failed</span>
        </span>
      );
    case 'pending':
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 whitespace-nowrap">
          <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Pending</span>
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
      className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">Agent activity</h2>
        <span className="font-mono text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
          {isRefreshing ? 'Syncing...' : `${activities.length} events`}
        </span>
      </div>

      <div
        role="tablist"
        aria-label="Filter agent activity"
        className="flex items-center gap-0.5 rounded-lg bg-slate-100 p-0.5"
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
              className={`min-h-[28px] flex-1 rounded-md px-2 py-0.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
                active
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {filtered.length === 0 ? (
        <p className="border-t border-slate-100 pt-2.5 text-xs text-slate-500 leading-snug">
          No recorded activity in this filter yet.
        </p>
      ) : (
        <ol className="max-h-[220px] overflow-y-auto divide-y divide-slate-100 border-t border-slate-100 pt-1">
          {filtered.map((item) => (
            <li key={item.id} className="py-2 first:pt-1.5 last:pb-0 space-y-0.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <CategoryIcon category={item.category} />
                  <span className="text-xs font-medium text-slate-900 truncate">
                    {item.title}
                  </span>
                </div>
                <ActivityStatusLabel status={item.status} />
              </div>

              <p className="text-[11px] text-slate-600 leading-snug line-clamp-2">
                {item.summary}
              </p>

              <div className="flex flex-wrap items-center gap-x-1.5 text-[10px] text-slate-400">
                <span>{item.channelLabel}</span>
                <span aria-hidden="true">·</span>
                <time className="font-mono tabular-nums">{formatDateTime(item.timestampIso)}</time>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
