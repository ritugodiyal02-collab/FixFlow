import { ChevronRight, RefreshCw, Filter } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/src/auth/AuthContext';
import { Button } from '@/src/components/ui/Button';
import { PageHeader } from '@/src/components/ui/PageHeader';
import { SearchInput } from '@/src/components/ui/SearchInput';
import { SegmentedControl, type SegmentedOption } from '@/src/components/ui/SegmentedControl';
import { EmptyState, ErrorState, FeedbackBanner, LoadingSkeleton } from '@/src/components/ui/StateBlocks';
import { JobStatusText } from '@/src/components/ui/StatusText';
import { useAsyncResource } from '@/src/hooks/useAsyncResource';
import { usePolling } from '@/src/hooks/usePolling';
import { dataServices } from '@/src/services';
import type { ServiceJob } from '@/src/types/domain';
import { formatApplianceCategory, formatCurrentTime, formatPriority } from '@/src/utils/format';

type TechnicianFilter = 'all' | 'action_needed' | 'scheduled' | 'completed';

function matchesFilter(job: ServiceJob, filter: TechnicianFilter): boolean {
  switch (filter) {
    case 'action_needed':
      return (
        job.status === 'ASSIGNED' ||
        job.status === 'IN_PROGRESS' ||
        job.status === 'INCOMPLETE_PART_REQUIRED' ||
        job.status === 'AWAITING_APPROVAL'
      );
    case 'scheduled':
      return job.status === 'REVISIT_SCHEDULED';
    case 'completed':
      return job.status === 'COMPLETED';
    case 'all':
      return true;
  }
}

export function TechnicianJobsPage() {
  const { user } = useAuth();
  const technicianId = user?.id ?? '';

  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<TechnicianFilter>('all');
  const [lastRefreshed, setLastRefreshed] = useState<string | null>(null);

  const { status, data: jobs, error, reload, softReload, isRefreshing } = useAsyncResource(
    (signal) => dataServices.jobs.listTechnicianJobs(technicianId, { signal }),
    [technicianId],
  );

  // Background polling for job list updates (e.g. manager approvals)
  usePolling({
    enabled: status === 'success',
    intervalMs: 15000,
    onPoll: softReload,
    isRefreshing,
  });

  const filterOptions = useMemo<SegmentedOption<TechnicianFilter>[]>(() => {
    const list = jobs ?? [];
    return [
      { value: 'all', label: 'All' },
      {
        value: 'action_needed',
        label: 'Open',
        count: list.filter((job) => matchesFilter(job, 'action_needed')).length,
      },
      {
        value: 'scheduled',
        label: 'Revisits',
        count: list.filter((job) => matchesFilter(job, 'scheduled')).length,
      },
      {
        value: 'completed',
        label: 'Completed',
        count: list.filter((job) => matchesFilter(job, 'completed')).length,
      },
    ];
  }, [jobs]);

  const filteredJobs = useMemo(() => {
    const list = [...(jobs ?? [])];
    const normalizedQuery = searchQuery.trim().toLowerCase();

    // 1. Filter
    const filtered = list.filter((job) => {
      if (!matchesFilter(job, filter)) {
        return false;
      }
      if (!normalizedQuery) {
        return true;
      }
      return (
        job.id.toLowerCase().includes(normalizedQuery) ||
        job.title.toLowerCase().includes(normalizedQuery) ||
        job.customer.locality.toLowerCase().includes(normalizedQuery) ||
        job.appliance.brand.toLowerCase().includes(normalizedQuery)
      );
    });

    // 2. Sort: ASSIGNED jobs first, then by update time
    return filtered.sort((a, b) => {
      if (a.status === 'ASSIGNED' && b.status !== 'ASSIGNED') return -1;
      if (a.status !== 'ASSIGNED' && b.status === 'ASSIGNED') return 1;
      return new Date(b.updatedAtIso).getTime() - new Date(a.updatedAtIso).getTime();
    });
  }, [jobs, filter, searchQuery]);

  function handleRefresh() {
    reload();
    setLastRefreshed(formatCurrentTime());
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="Assigned Jobs"
        description="Daily service queue and appliance repair tracking."
        action={
          <Button
            variant="secondary"
            size="sm"
            onClick={handleRefresh}
            disabled={status === 'loading'}
            className="bg-white"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${status === 'loading' ? 'animate-spin' : ''}`} />
            <span>Sync Records</span>
          </Button>
        }
      />

      {lastRefreshed && status === 'success' && (
        <FeedbackBanner
          tone="success"
          title="Records Updated"
          description={`Synchronized with backend at ${lastRefreshed}.`}
        />
      )}

      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between bg-white p-4 rounded-2xl border border-border-base shadow-sm">
        <div className="flex items-center gap-3">
           <div className="p-2 bg-emerald-50 rounded-lg text-emerald-600 hidden sm:block">
              <Filter className="h-4 w-4" />
           </div>
           <SegmentedControl
            options={filterOptions}
            value={filter}
            onChange={setFilter}
            ariaLabel="Filter assigned jobs"
          />
        </div>
        <div className="relative group flex-1 max-w-sm">
          <SearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search by ID or Brand..."
            ariaLabel="Search service jobs"
          />
        </div>
      </div>

      {status === 'loading' && <LoadingSkeleton rows={4} variant="list" />}

      {status === 'error' && (
        <ErrorState
          title="Connection Failure"
          message={error ?? 'Could not retrieve your assigned jobs.'}
          onRetry={reload}
        />
      )}

      {status === 'success' && filteredJobs.length === 0 && (
        <EmptyState
          title="Queue Empty"
          description={
            searchQuery || filter !== 'all'
              ? 'No jobs match your current search or status criteria.'
              : 'You have no assigned repair jobs in your queue at this time.'
          }
          action={
            (searchQuery || filter !== 'all') && (
              <Button
                variant="secondary"
                onClick={() => {
                  setSearchQuery('');
                  setFilter('all');
                }}
                className="bg-white font-bold"
              >
                Clear all filters
              </Button>
            )
          }
        />
      )}

      {status === 'success' && filteredJobs.length > 0 && (
        <section
          aria-label="Assigned job list"
          className="overflow-hidden rounded-2xl border border-border-base bg-card-bg divide-y divide-slate-50 shadow-md"
        >
          {filteredJobs.map((job) => (
            <Link
              key={job.id}
              to={`/technician/jobs/${job.id}`}
              className="group flex min-h-[88px] items-center justify-between gap-6 px-6 py-5 hover:bg-emerald-50/20 transition-all duration-300 relative overflow-hidden"
            >
              {/* Status color strip */}
              <div className={`absolute left-0 top-0 bottom-0 w-1 bg-primary-emerald opacity-0 group-hover:opacity-100 transition-opacity`} />
              
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-black uppercase tracking-widest text-slate-400">
                  <span className="text-slate-900">{job.id}</span>
                  <span aria-hidden="true" className="opacity-30">|</span>
                  <span>{job.appliance.brand} {formatApplianceCategory(job.appliance.category)}</span>
                  <span aria-hidden="true" className="opacity-30">|</span>
                  <span className="text-emerald-600 font-black">{formatPriority(job.priority)} priority</span>
                </div>

                <h2 className="text-base font-bold text-slate-900 group-hover:text-primary-emerald transition-colors leading-tight">
                  {job.title}
                </h2>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
                  <JobStatusText job={job} />
                  <div className="flex items-center gap-1.5 text-xs text-slate-500 font-bold uppercase tracking-tighter">
                    <span className="opacity-30">•</span>
                    <span>{job.customer.locality}</span>
                    <span className="opacity-30">•</span>
                    <span className="tabular-nums">
                      {job.confirmedRevisitWindow
                        ? `Revisit: ${job.confirmedRevisitWindow.split('·')[0]}`
                        : job.scheduledSlot.split(',')[0]}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-50 text-slate-300 group-hover:bg-primary-emerald group-hover:text-white group-hover:rotate-0 -rotate-45 transition-all duration-500 shadow-inner">
                <ChevronRight className="h-6 w-6" />
              </div>
            </Link>
          ))}
        </section>
      )}
    </div>
  );
}
