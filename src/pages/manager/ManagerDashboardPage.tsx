import { ArrowRight, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/src/components/ui/Button';
import { PageHeader } from '@/src/components/ui/PageHeader';
import { ErrorState, FeedbackBanner, LoadingSkeleton } from '@/src/components/ui/StateBlocks';
import {
  JobStatusText,
  PurchaseStatusText,
  SlaSeverityText,
} from '@/src/components/ui/StatusText';
import { useAsyncResource } from '@/src/hooks/useAsyncResource';
import { dataServices } from '@/src/services';
import { formatCurrentTime, formatDateTime, formatInr } from '@/src/utils/format';

export function ManagerDashboardPage() {
  const navigate = useNavigate();
  const [lastRefreshed, setLastRefreshed] = useState<string | null>(null);

  const { status, data, error, reload } = useAsyncResource(
    async (signal) => {
      const [summary, approvals, jobs, slaAlerts] = await Promise.all([
        dataServices.dashboard.getManagerSummary({ signal }),
        dataServices.approvals.listPurchaseRequests({ signal }),
        dataServices.jobs.listAllJobs({ signal }),
        dataServices.slaAlerts.listSlaAlerts({ signal }),
      ]);
      return { summary, approvals, jobs, slaAlerts };
    },
    [],
  );

  function handleRefresh() {
    reload();
    setLastRefreshed(formatCurrentTime());
  }

  const pendingApprovals = data
    ? data.approvals.filter((pr) => pr.status === 'PENDING_APPROVAL')
    : [];
  const openAlerts = data ? data.slaAlerts.filter((alert) => alert.status === 'OPEN') : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Operations overview"
        description="Monitor incomplete repairs, pending procurement approvals, and jobs approaching SLA deadlines."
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
          title={`Operations snapshot refreshed at ${lastRefreshed}`}
          description="Loaded synthetic session records from the separated mock service layer."
        />
      )}

      {status === 'loading' && (
        <div className="space-y-6">
          <LoadingSkeleton rows={3} variant="table" />
          <LoadingSkeleton rows={4} variant="table" />
        </div>
      )}

      {status === 'error' && (
        <ErrorState
          title="Unable to load operations overview"
          message={error ?? 'An unexpected error occurred.'}
          onRetry={reload}
        />
      )}

      {status === 'success' && data && (
        <>
          {/* Single-elevation 4-column metric strip */}
          <section
            aria-label="Key operational counts"
            className="grid grid-cols-1 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4"
          >
            <div className="p-5">
              <p className="text-xs font-medium text-slate-500">Active service jobs</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {data.summary.activeJobsCount}
              </p>
              <p className="mt-1 text-xs text-slate-500 tabular-nums">
                {data.summary.revisitsScheduledCount}{' '}
                {data.summary.revisitsScheduledCount === 1 ? 'revisit' : 'revisits'} confirmed
              </p>
            </div>

            <div className="p-5">
              <p className="text-xs font-medium text-slate-500">Incomplete · Part pending</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
                {data.summary.incompleteJobsCount}
              </p>
              <p className="mt-1 text-xs text-slate-500">Awaiting spare stock or decision</p>
            </div>

            <div className="p-5">
              <p className="text-xs font-medium text-slate-500">Pending approvals</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {data.summary.pendingApprovalsCount}
              </p>
              <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
                {formatInr(data.summary.pendingApprovalValueInr)} estimated total
              </p>
            </div>

            <div className="p-5">
              <p className="text-xs font-medium text-slate-500">Open SLA alerts</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-red-700 tabular-nums">
                {data.summary.openSlaAlertsCount}
              </p>
              <p className="mt-1 text-xs text-slate-500">Requires manager attention</p>
            </div>
          </section>

          <div className="grid gap-6 lg:grid-cols-12 items-start">
            {/* Pending approvals table preview */}
            <section className="lg:col-span-7 overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Pending purchase approvals
                  </h2>
                  <p className="text-xs text-slate-500">
                    Procurement requests awaiting explicit manager review.
                  </p>
                </div>
                <Link
                  to="/manager/approvals"
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0"
                >
                  <span>View all</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>

              {pendingApprovals.length === 0 ? (
                <p className="px-5 py-8 text-sm text-slate-500">
                  No purchase requests are awaiting approval.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {pendingApprovals.map((pr) => (
                    <Link
                      key={pr.id}
                      to={`/manager/approvals?selected=${pr.id}`}
                      className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between hover:bg-slate-50 transition-colors"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                          <span className="font-mono font-medium text-slate-900">{pr.id}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{pr.jobId}</span>
                          <span aria-hidden="true">·</span>
                          <span>{pr.requestedByTechnicianName}</span>
                        </div>
                        <p className="text-sm font-medium text-slate-900 truncate">{pr.partName}</p>
                        <PurchaseStatusText status={pr.status} />
                      </div>

                      <div className="text-left sm:text-right shrink-0">
                        <p className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                          {formatInr(pr.totalAmountInr)}
                        </p>
                        <p className="text-xs text-slate-500 tabular-nums">
                          Order qty {pr.shortageQuantity} ·{' '}
                          {pr.compatibilityVerified ? 'OEM matched' : 'Check fit'}
                        </p>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </section>

            {/* Open SLA watchlist preview */}
            <section className="lg:col-span-5 overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">SLA watchlist</h2>
                  <p className="text-xs text-slate-500">Jobs nearing service-level deadlines.</p>
                </div>
                <Link
                  to="/manager/sla-alerts"
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0"
                >
                  <span>All alerts</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>

              {openAlerts.length === 0 ? (
                <p className="px-5 py-8 text-sm text-slate-500">
                  No open SLA alerts at this time.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {openAlerts.map((alert) => (
                    <Link
                      key={alert.id}
                      to={`/manager/sla-alerts?selected=${alert.id}`}
                      className="block px-5 py-4 hover:bg-slate-50 transition-colors space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <SlaSeverityText severity={alert.severity} />
                        <span className="font-mono text-xs text-slate-600 tabular-nums">
                          {alert.hoursRemaining.toFixed(1)}h left
                        </span>
                      </div>
                      <p className="text-sm font-medium text-slate-900">
                        <span className="font-mono text-xs text-slate-500 mr-1.5">
                          {alert.jobId}
                        </span>
                        {alert.jobTitle}
                      </p>
                      <p className="text-xs text-slate-600 leading-relaxed">{alert.delayReason}</p>
                    </Link>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Active jobs overview */}
          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Recent service jobs</h2>
                <p className="text-xs text-slate-500">
                  Latest technician assignments and workflow statuses across all zones.
                </p>
              </div>
              <Link
                to="/manager/jobs"
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0"
              >
                <span>Manage jobs</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-5 py-3">Job ID</th>
                    <th className="px-4 py-3">Issue & Appliance</th>
                    <th className="px-4 py-3">Technician</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">SLA Deadline</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.jobs.slice(0, 5).map((job) => (
                    <tr
                      key={job.id}
                      tabIndex={0}
                      onClick={() => navigate(`/manager/jobs?selected=${job.id}`)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          navigate(`/manager/jobs?selected=${job.id}`);
                        }
                      }}
                      className="cursor-pointer hover:bg-slate-50 focus-visible:bg-slate-50 transition-colors"
                    >
                      <td className="px-5 py-3 font-mono text-xs font-medium text-slate-900 whitespace-nowrap">
                        {job.id}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900 truncate max-w-md">{job.title}</p>
                        <p className="text-xs text-slate-500">
                          {job.appliance.brand} {job.appliance.modelNumber} ·{' '}
                          {job.customer.locality}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                        {job.assignedTechnician.name}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <JobStatusText status={job.status} />
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {formatDateTime(job.slaDeadlineIso)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
