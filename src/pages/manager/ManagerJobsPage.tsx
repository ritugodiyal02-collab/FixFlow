import { RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { JobDetailDrawer } from '@/src/components/domain/JobDetailDrawer';
import { Button } from '@/src/components/ui/Button';
import { PageHeader } from '@/src/components/ui/PageHeader';
import { SearchInput } from '@/src/components/ui/SearchInput';
import { SegmentedControl, type SegmentedOption } from '@/src/components/ui/SegmentedControl';
import {
  EmptyState,
  ErrorState,
  FeedbackBanner,
  LoadingSkeleton,
} from '@/src/components/ui/StateBlocks';
import { JobStatusText } from '@/src/components/ui/StatusText';
import { useAsyncResource } from '@/src/hooks/useAsyncResource';
import { dataServices } from '@/src/services';
import type { ApplianceCategory, ServiceJob } from '@/src/types/domain';
import {
  formatApplianceCategory,
  formatCurrentTime,
  formatDateTime,
  formatPriority,
} from '@/src/utils/format';

type ManagerJobFilter = 'all' | 'incomplete' | 'active' | 'scheduled' | 'completed';
type CategoryFilter = 'ALL' | ApplianceCategory;

function matchesJobFilter(job: ServiceJob, filter: ManagerJobFilter): boolean {
  switch (filter) {
    case 'incomplete':
      return (
        job.status === 'INCOMPLETE_PART_REQUIRED' || job.status === 'AWAITING_APPROVAL'
      );
    case 'active':
      return job.status === 'ASSIGNED' || job.status === 'IN_PROGRESS';
    case 'scheduled':
      return job.status === 'REVISIT_SCHEDULED';
    case 'completed':
      return job.status === 'COMPLETED';
    case 'all':
      return true;
  }
}

export function ManagerJobsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [statusFilter, setStatusFilter] = useState<ManagerJobFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [lastRefreshed, setLastRefreshed] = useState<string | null>(null);

  const selectedJobId = searchParams.get('selected');

  const { status, data: jobs, error, reload } = useAsyncResource(
    (signal) => dataServices.jobs.listAllJobs({ signal }),
    [],
  );

  const statusOptions = useMemo<SegmentedOption<ManagerJobFilter>[]>(() => {
    const list = jobs ?? [];
    return [
      { value: 'all', label: 'All', count: list.length },
      {
        value: 'incomplete',
        label: 'Incomplete',
        count: list.filter((job) => matchesJobFilter(job, 'incomplete')).length,
      },
      {
        value: 'active',
        label: 'Active',
        count: list.filter((job) => matchesJobFilter(job, 'active')).length,
      },
      {
        value: 'scheduled',
        label: 'Revisits',
        count: list.filter((job) => matchesJobFilter(job, 'scheduled')).length,
      },
      {
        value: 'completed',
        label: 'Completed',
        count: list.filter((job) => matchesJobFilter(job, 'completed')).length,
      },
    ];
  }, [jobs]);

  const categoryOptions: readonly SegmentedOption<CategoryFilter>[] = [
    { value: 'ALL', label: 'All units' },
    { value: 'AC', label: 'AC' },
    { value: 'REFRIGERATOR', label: 'Refrigerator' },
  ];

  const filteredJobs = useMemo(() => {
    const list = jobs ?? [];
    const normalized = searchQuery.trim().toLowerCase();

    return list.filter((job) => {
      if (!matchesJobFilter(job, statusFilter)) {
        return false;
      }
      if (categoryFilter !== 'ALL' && job.appliance.category !== categoryFilter) {
        return false;
      }
      if (!normalized) {
        return true;
      }
      return (
        job.id.toLowerCase().includes(normalized) ||
        job.title.toLowerCase().includes(normalized) ||
        job.assignedTechnician.name.toLowerCase().includes(normalized) ||
        job.customer.locality.toLowerCase().includes(normalized) ||
        job.appliance.brand.toLowerCase().includes(normalized)
      );
    });
  }, [jobs, statusFilter, categoryFilter, searchQuery]);

  function handleSelectJob(jobId: string) {
    setSearchParams({ selected: jobId }, { replace: true });
  }

  function handleCloseDrawer() {
    setSearchParams({}, { replace: true });
  }

  function handleRefresh() {
    reload();
    setLastRefreshed(formatCurrentTime());
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Service jobs"
        description="Track every AC and refrigerator repair job across field zones, inspect visit outcomes, and review audit logs."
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
          title={`Service jobs refreshed at ${lastRefreshed}`}
          description="Loaded synthetic session records from the separated mock service layer."
        />
      )}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl
            options={statusOptions}
            value={statusFilter}
            onChange={setStatusFilter}
            ariaLabel="Filter jobs by workflow status"
          />
          <SegmentedControl
            options={categoryOptions}
            value={categoryFilter}
            onChange={setCategoryFilter}
            ariaLabel="Filter jobs by appliance type"
          />
        </div>
        <SearchInput
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search job ID, technician, or locality"
          ariaLabel="Search service jobs"
        />
      </div>

      {status === 'loading' && <LoadingSkeleton rows={5} variant="table" />}

      {status === 'error' && (
        <ErrorState
          title="Could not load service jobs"
          message={error ?? 'An unexpected error occurred.'}
          onRetry={reload}
        />
      )}

      {status === 'success' && filteredJobs.length === 0 && (
        <EmptyState
          title="No jobs match these filters"
          description="Adjust the status, appliance category, or search input to view jobs."
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setStatusFilter('all');
                setCategoryFilter('ALL');
                setSearchQuery('');
              }}
            >
              Reset filters
            </Button>
          }
        />
      )}

      {status === 'success' && filteredJobs.length > 0 && (
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-5 py-3">Job ID</th>
                  <th className="px-4 py-3">Service Summary</th>
                  <th className="px-4 py-3">Technician</th>
                  <th className="px-4 py-3">Priority</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">SLA Deadline</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredJobs.map((job) => (
                  <tr
                    key={job.id}
                    tabIndex={0}
                    onClick={() => handleSelectJob(job.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        handleSelectJob(job.id);
                      }
                    }}
                    className="cursor-pointer hover:bg-slate-50 focus-visible:bg-slate-50 transition-colors"
                  >
                    <td className="px-5 py-3.5 font-mono text-xs font-medium text-slate-900 whitespace-nowrap">
                      {job.id}
                    </td>
                    <td className="px-4 py-3.5">
                      <p className="font-medium text-slate-900">{job.title}</p>
                      <p className="text-xs text-slate-500">
                        {formatApplianceCategory(job.appliance.category)} · {job.appliance.brand}{' '}
                        {job.appliance.modelNumber} · {job.customer.locality}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <p className="text-slate-800">{job.assignedTechnician.name}</p>
                      <p className="text-xs text-slate-500">{job.assignedTechnician.zone}</p>
                    </td>
                    <td className="px-4 py-3.5 text-xs font-medium text-slate-700 whitespace-nowrap">
                      {formatPriority(job.priority)}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <JobStatusText status={job.status} />
                      {job.confirmedRevisitWindow && (
                        <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                          Revisit: {job.confirmedRevisitWindow}
                        </p>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {formatDateTime(job.slaDeadlineIso)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <JobDetailDrawer jobId={selectedJobId} onClose={handleCloseDrawer} />
    </div>
  );
}
