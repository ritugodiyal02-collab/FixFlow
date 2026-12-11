import { ArrowRight, RefreshCw, Zap, Clock, ClipboardCheck, ShieldAlert } from 'lucide-react';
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
    <div className="space-y-8">
      <PageHeader
        title="Dashboard"
        description="Global field-service operations and procurement oversight."
        action={
          <Button
            variant="secondary"
            size="sm"
            onClick={handleRefresh}
            disabled={status === 'loading'}
            className="bg-white"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${status === 'loading' ? 'animate-spin' : ''}`} />
            <span>Refresh Data</span>
          </Button>
        }
      />

      {lastRefreshed && status === 'success' && (
        <FeedbackBanner
          tone="success"
          title="Data Synchronized"
          description={`Operations snapshot refreshed at ${lastRefreshed}.`}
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
          title="System Sync Error"
          message={error ?? 'An unexpected error occurred while fetching dashboard data.'}
          onRetry={reload}
        />
      )}

      {status === 'success' && data && (
        <>
          {/* Green-themed metric grid */}
          <section
            aria-label="Operations metrics"
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
          >
            <div className="bg-card-bg p-6 rounded-2xl border border-border-base shadow-sm group hover:border-emerald-200 transition-all">
              <div className="flex items-center justify-between mb-4">
                <div className="p-2 bg-emerald-50 rounded-lg text-primary-emerald group-hover:bg-primary-emerald group-hover:text-white transition-colors">
                  <Zap className="h-5 w-5" />
                </div>
                <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Active</span>
              </div>
              <p className="text-3xl font-black text-slate-900 tabular-nums">
                {data.summary.activeJobsCount}
              </p>
              <h3 className="text-xs font-bold text-slate-500 uppercase tracking-tight mt-1">Total Service Jobs</h3>
            </div>

            <div className="bg-card-bg p-6 rounded-2xl border border-border-base shadow-sm group hover:border-amber-200 transition-all">
              <div className="flex items-center justify-between mb-4">
                <div className="p-2 bg-amber-50 rounded-lg text-amber-600 group-hover:bg-amber-500 group-hover:text-white transition-colors">
                  <Clock className="h-5 w-5" />
                </div>
                <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Waiting</span>
              </div>
              <p className="text-3xl font-black text-amber-700 tabular-nums">
                {data.summary.incompleteJobsCount}
              </p>
              <h3 className="text-xs font-bold text-slate-500 uppercase tracking-tight mt-1">Pending Parts</h3>
            </div>

            <div className="bg-card-bg p-6 rounded-2xl border border-border-base shadow-sm group hover:border-emerald-200 transition-all">
              <div className="flex items-center justify-between mb-4">
                <div className="p-2 bg-emerald-50 rounded-lg text-primary-emerald group-hover:bg-primary-emerald group-hover:text-white transition-colors">
                  <ClipboardCheck className="h-5 w-5" />
                </div>
                <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Review</span>
              </div>
              <p className="text-3xl font-black text-slate-900 tabular-nums">
                {data.summary.pendingApprovalsCount}
              </p>
              <h3 className="text-xs font-bold text-slate-500 uppercase tracking-tight mt-1">Pending Approvals</h3>
            </div>

            <div className="bg-card-bg p-6 rounded-2xl border border-border-base shadow-sm group hover:border-red-200 transition-all">
              <div className="flex items-center justify-between mb-4">
                <div className="p-2 bg-red-50 rounded-lg text-red-600 group-hover:bg-red-600 group-hover:text-white transition-colors">
                  <ShieldAlert className="h-5 w-5" />
                </div>
                <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Alerts</span>
              </div>
              <p className="text-3xl font-black text-red-700 tabular-nums">
                {data.summary.openSlaAlertsCount}
              </p>
              <h3 className="text-xs font-bold text-slate-500 uppercase tracking-tight mt-1">Open SLA Alerts</h3>
            </div>
          </section>

          <div className="grid gap-8 lg:grid-cols-12 items-start">
            {/* Pending approvals card */}
            <section className="lg:col-span-7 overflow-hidden rounded-2xl border border-border-base bg-card-bg shadow-sm">
              <div className="flex items-center justify-between gap-4 border-b border-border-base bg-panel-bg px-6 py-4">
                <div>
                  <h2 className="text-sm font-black text-slate-900 uppercase tracking-tight">
                    Procurement Approvals
                  </h2>
                </div>
                <Link
                  to="/manager/approvals"
                  className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-widest text-primary-emerald hover:text-emerald-800 transition-colors"
                >
                  <span>View All</span>
                  <ArrowRight className="h-3 w-3" />
                </Link>
              </div>

              {pendingApprovals.length === 0 ? (
                <div className="p-12 text-center">
                   <p className="text-sm text-slate-400 font-medium italic">No pending requests.</p>
                </div>
              ) : (
                <div className="divide-y divide-slate-50">
                  {pendingApprovals.map((pr) => (
                    <Link
                      key={pr.id}
                      to={`/manager/approvals?selected=${pr.id}`}
                      className="flex flex-col gap-4 px-6 py-5 sm:flex-row sm:items-center sm:justify-between hover:bg-emerald-50/30 transition-colors group"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 text-[10px] font-bold text-slate-400">
                          <span className="text-slate-900">{pr.id}</span>
                          <span aria-hidden="true" className="opacity-30">|</span>
                          <span>{pr.jobId}</span>
                        </div>
                        <p className="text-sm font-bold text-slate-900 group-hover:text-primary-emerald transition-colors truncate">
                          {pr.partName}
                        </p>
                        <PurchaseStatusText status={pr.status} />
                      </div>

                      <div className="text-left sm:text-right shrink-0">
                        <p className="font-mono text-base font-black text-slate-900 tabular-nums">
                          {formatInr(pr.totalAmountInr)}
                        </p>
                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-tighter">
                          Qty {pr.shortageQuantity} · {pr.compatibilityVerified ? 'OEM MATCH' : 'VERIFY'}
                        </p>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </section>

            {/* SLAwatchlist preview */}
            <section className="lg:col-span-5 overflow-hidden rounded-2xl border border-border-base bg-card-bg shadow-sm">
              <div className="flex items-center justify-between gap-4 border-b border-border-base bg-panel-bg px-6 py-4">
                <h2 className="text-sm font-black text-slate-900 uppercase tracking-tight">SLA Watchlist</h2>
                <Link
                  to="/manager/sla-alerts"
                  className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-widest text-primary-emerald hover:text-emerald-800 transition-colors"
                >
                  <span>All Alerts</span>
                  <ArrowRight className="h-3 w-3" />
                </Link>
              </div>

              {openAlerts.length === 0 ? (
                <div className="p-12 text-center">
                   <p className="text-sm text-slate-400 font-medium italic">No active alerts.</p>
                </div>
              ) : (
                <div className="divide-y divide-slate-50 font-medium">
                  {openAlerts.map((alert) => (
                    <Link
                      key={alert.id}
                      to={`/manager/sla-alerts?selected=${alert.id}`}
                      className="block px-6 py-5 hover:bg-red-50/30 transition-colors space-y-2 group"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <SlaSeverityText severity={alert.severity} />
                        <span className="font-mono text-[10px] font-bold text-red-600 tabular-nums bg-red-50 px-2 py-0.5 rounded-full border border-red-100">
                          {alert.hoursRemaining.toFixed(1)}H LEFT
                        </span>
                      </div>
                      <p className="text-sm font-bold text-slate-900 group-hover:text-red-700 transition-colors">
                        <span className="text-[10px] font-mono text-slate-400 mr-2">{alert.jobId}</span>
                        {alert.jobTitle}
                      </p>
                      <p className="text-xs text-slate-500 leading-relaxed line-clamp-2">{alert.delayReason}</p>
                    </Link>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Active jobs overview */}
          <section className="overflow-hidden rounded-2xl border border-border-base bg-card-bg shadow-sm">
            <div className="flex items-center justify-between gap-4 border-b border-border-base bg-panel-bg px-6 py-4">
              <div>
                <h2 className="text-sm font-black text-slate-900 uppercase tracking-tight">Recent Service Jobs</h2>
              </div>
              <Link
                to="/manager/jobs"
                className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-widest text-primary-emerald hover:text-emerald-800 transition-colors"
              >
                <span>Manage All</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-sm font-medium">
                <thead className="border-b border-border-base bg-panel-bg text-[10px] font-black uppercase tracking-widest text-slate-400">
                  <tr>
                    <th className="px-6 py-3 font-black">ID</th>
                    <th className="px-4 py-3 font-black">Issue & Appliance</th>
                    <th className="px-4 py-3 font-black">Technician</th>
                    <th className="px-4 py-3 font-black">Status</th>
                    <th className="px-6 py-3 text-right font-black">Deadline</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {data.jobs.slice(0, 6).map((job) => (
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
                      className="cursor-pointer hover:bg-emerald-50/20 focus-visible:bg-emerald-50/20 transition-colors group"
                    >
                      <td className="px-6 py-4 font-mono text-xs font-bold text-slate-900">
                        {job.id}
                      </td>
                      <td className="px-4 py-4">
                        <p className="font-bold text-slate-900 group-hover:text-primary-emerald transition-colors truncate max-w-md">{job.title}</p>
                        <p className="text-[11px] text-slate-400 font-bold uppercase tracking-tighter mt-0.5">
                          {job.appliance.brand} {job.appliance.modelNumber} · {job.customer.locality}
                        </p>
                      </td>
                      <td className="px-4 py-4 text-slate-600 whitespace-nowrap">
                        <p className="font-bold text-xs">{job.assignedTechnician.name}</p>
                      </td>
                      <td className="px-4 py-4 whitespace-nowrap">
                        <JobStatusText status={job.status} />
                      </td>
                      <td className="px-6 py-4 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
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
