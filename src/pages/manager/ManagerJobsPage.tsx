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
  const statusFilterParam = searchParams.get('status') as ManagerJobFilter | null;
  const [statusFilter, setStatusFilter] = useState<ManagerJobFilter>(statusFilterParam || 'all');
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
      { value: 'all', label: 'All' },
      {
        value: 'incomplete',
        label: 'Needs Parts',
        count: list.filter((job) => matchesJobFilter(job, 'incomplete')).length,
      },
      {
        value: 'active',
        label: 'In Field',
        count: list.filter((job) => matchesJobFilter(job, 'active')).length,
      },
      {
        value: 'scheduled',
        label: 'Revisits',
        count: list.filter((job) => matchesJobFilter(job, 'scheduled')).length,
      },
      {
        value: 'completed',
        label: 'Closed',
        count: list.filter((job) => matchesJobFilter(job, 'completed')).length,
      },
    ];
  }, [jobs]);

  const categoryOptions: readonly SegmentedOption<CategoryFilter>[] = [
    { value: 'ALL', label: 'All Units' },
    { value: 'AC', label: 'AC' },
    { value: 'REFRIGERATOR', label: 'Fridge' },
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
    setSearchParams((prev) => {
       const next = new URLSearchParams(prev);
       next.set('selected', jobId);
       return next;
    }, { replace: true });
  }

  function handleCloseDrawer() {
    setSearchParams((prev) => {
       const next = new URLSearchParams(prev);
       next.delete('selected');
       return next;
    }, { replace: true });
  }

  function handleRefresh() {
    reload();
    setLastRefreshed(formatCurrentTime());
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="Field Operations"
        description="Monitor every active repair and coordinate field technician deployments."
        action={
          <Button
            variant="secondary"
            size="sm"
            onClick={handleRefresh}
            disabled={status === 'loading'}
            className="bg-white"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${status === 'loading' ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </Button>
        }
      />

      {lastRefreshed && status === 'success' && (
        <FeedbackBanner
          tone="success"
          title="Data Updated"
          description={`Records synchronized at ${lastRefreshed}.`}
        />
      )}

      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between bg-card-bg p-4 rounded-2xl border border-border-base shadow-sm">
        <div className="flex flex-wrap items-center gap-4">
           <div className="flex items-center gap-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Filter By</span>
              <SegmentedControl
                options={statusOptions}
                value={statusFilter}
                onChange={setStatusFilter}
                ariaLabel="Status filter"
              />
           </div>
           <div className="flex items-center gap-2 border-l border-slate-100 pl-4">
              <SegmentedControl
                options={categoryOptions}
                value={categoryFilter}
                onChange={setCategoryFilter}
                ariaLabel="Category filter"
              />
           </div>
        </div>
        <div className="flex-1 max-sm:w-full max-w-sm">
          <SearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search technician or locality..."
            ariaLabel="Search service jobs"
          />
        </div>
      </div>

      {status === 'loading' && <LoadingSkeleton rows={5} variant="table" />}

      {status === 'error' && (
        <ErrorState
          title="Service Sync Failure"
          message={error ?? 'An unexpected error occurred.'}
          onRetry={reload}
        />
      )}

      {status === 'success' && filteredJobs.length === 0 && (
        <EmptyState
          title="No Matching Jobs"
          description="Try adjusting your filters or search terms."
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setStatusFilter('all');
                setCategoryFilter('ALL');
                setSearchQuery('');
              }}
              className="bg-white"
            >
              Reset Filters
            </Button>
          }
        />
      )}

      {status === 'success' && filteredJobs.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-border-base bg-card-bg shadow-md">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-sm font-medium">
              <thead className="border-b border-border-base bg-panel-bg text-[10px] font-black uppercase tracking-widest text-slate-400">
                <tr>
                  <th className="px-6 py-4">Job ID</th>
                  <th className="px-4 py-4">Service Details</th>
                  <th className="px-4 py-4">Assignee</th>
                  <th className="px-4 py-4">Priority</th>
                  <th className="px-4 py-4">Workflow Status</th>
                  <th className="px-6 py-4 text-right">Deadline</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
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
                    className="cursor-pointer hover:bg-emerald-50/20 focus-visible:bg-emerald-50/20 transition-colors group"
                  >
                    <td className="px-6 py-5 font-mono text-xs font-bold text-slate-900 whitespace-nowrap">
                      {job.id}
                    </td>
                    <td className="px-4 py-5">
                      <p className="font-bold text-slate-900 group-hover:text-primary-emerald transition-colors">{job.title}</p>
                      <p className="text-[11px] text-slate-400 font-bold uppercase tracking-tighter mt-0.5">
                        {formatApplianceCategory(job.appliance.category)} · {job.appliance.brand}{' '}
                        {job.appliance.modelNumber} · {job.customer.locality}
                      </p>
                    </td>
                    <td className="px-4 py-5 whitespace-nowrap">
                      <p className="text-slate-700 font-bold text-xs">{job.assignedTechnician.name}</p>
                      <p className="text-[10px] text-slate-400 font-medium">{job.assignedTechnician.zone}</p>
                    </td>
                    <td className="px-4 py-5 whitespace-nowrap">
                       <span className={`text-[10px] font-black uppercase tracking-widest ${
                         job.priority === 'URGENT' ? 'text-red-600 bg-red-50 border-red-100 px-2 py-0.5 rounded border' : 
                         job.priority === 'HIGH' ? 'text-amber-600 bg-amber-50 border-amber-100 px-2 py-0.5 rounded border' :
                         'text-slate-500'
                       }`}>
                         {formatPriority(job.priority)}
                       </span>
                    </td>
                    <td className="px-4 py-5 whitespace-nowrap">
                      <JobStatusText status={job.status} />
                      {job.confirmedRevisitWindow && (
                        <p className="mt-1 text-[10px] text-slate-400 font-black uppercase tracking-tighter">
                          REVISIT: {job.confirmedRevisitWindow.split('·')[0]}
                        </p>
                      )}
                    </td>
                    <td className="px-6 py-5 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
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
