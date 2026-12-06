import { ChevronRight, RefreshCw } from 'lucide-react';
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

  const { status, data: jobs, error, reload } = useAsyncResource(
    (signal) => dataServices.jobs.listTechnicianJobs(technicianId, { signal }),
    [technicianId],
  );

  const filterOptions = useMemo<SegmentedOption<TechnicianFilter>[]>(() => {
    const list = jobs ?? [];
    return [
      { value: 'all', label: 'All', count: list.length },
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
    const list = jobs ?? [];
    const normalizedQuery = searchQuery.trim().toLowerCase();

    return list.filter((job) => {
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
  }, [jobs, filter, searchQuery]);

  function handleRefresh() {
    reload();
    setLastRefreshed(formatCurrentTime());
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Assigned service jobs"
        description="Select a job to inspect appliance details, persisted visit history, and spare-part status."
        action={
          <Button
            variant="secondary"
            size="sm"
            onClick={handleRefresh}
            disabled={status === 'loading'}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Refresh</span>
          </Button>
        }
      />

      {lastRefreshed && status === 'success' && (
        <FeedbackBanner
          tone="success"
          title={`Job list refreshed at ${lastRefreshed}`}
          description="Displaying synthetic Phase 1 records from the isolated mock service layer."
        />
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <SegmentedControl
          options={filterOptions}
          value={filter}
          onChange={setFilter}
          ariaLabel="Filter assigned jobs"
        />
        <SearchInput
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search job ID, brand, or locality"
          ariaLabel="Search assigned service jobs"
        />
      </div>

      {status === 'loading' && <LoadingSkeleton rows={4} variant="list" />}

      {status === 'error' && (
        <ErrorState
          title="Could not load assigned jobs"
          message={error ?? 'An unexpected error occurred.'}
          onRetry={reload}
        />
      )}

      {status === 'success' && filteredJobs.length === 0 && (
        <EmptyState
          title="No matching service jobs"
          description={
            searchQuery || filter !== 'all'
              ? 'No assigned jobs match the current search or status filter.'
              : 'You have no assigned service jobs in this queue right now.'
          }
          action={
            (searchQuery || filter !== 'all') && (
              <Button
                variant="secondary"
                onClick={() => {
                  setSearchQuery('');
                  setFilter('all');
                }}
              >
                Reset filters
              </Button>
            )
          }
        />
      )}

      {status === 'success' && filteredJobs.length > 0 && (
        <section
          aria-label="Assigned job list"
          className="overflow-hidden rounded-xl border border-slate-200 bg-white divide-y divide-slate-200"
        >
          {filteredJobs.map((job) => (
            <Link
              key={job.id}
              to={`/technician/jobs/${job.id}`}
              className="group flex min-h-[76px] items-center justify-between gap-4 px-4 py-4 sm:px-5 hover:bg-slate-50 transition-colors duration-150"
            >
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                  <span className="font-mono font-medium text-slate-800">{job.id}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatApplianceCategory(job.appliance.category)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{job.appliance.brand}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatPriority(job.priority)} priority</span>
                </div>

                <h2 className="text-sm sm:text-base font-semibold text-slate-900 group-hover:text-blue-700 transition-colors">
                  {job.title}
                </h2>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                  <JobStatusText status={job.status} />
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span>{job.customer.locality}</span>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="tabular-nums">
                    {job.confirmedRevisitWindow
                      ? `Revisit: ${job.confirmedRevisitWindow}`
                      : job.scheduledSlot}
                  </span>
                </div>
              </div>

              <ChevronRight
                className="h-5 w-5 shrink-0 text-slate-400 group-hover:text-slate-700 transition-colors"
                aria-hidden="true"
              />
            </Link>
          ))}
        </section>
      )}
    </div>
  );
}
