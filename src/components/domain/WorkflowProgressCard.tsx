import {
  CheckCircle2,
  ChevronRight,
  Circle,
  Loader2,
  XCircle,
} from 'lucide-react';
import {
  PurchaseStatusText,
  SlaSeverityText,
  StatusText,
  StockStatusText,
} from '@/src/components/ui/StatusText';
import type { ServiceJobDetail } from '@/src/types/domain';
import type { WorkflowProgressStep, WorkflowStepStatus } from '@/src/utils/technicianWorkflow';
import {
  formatDateTime,
  formatInr,
  formatRevisitStatus,
  formatVisitOutcome,
} from '@/src/utils/format';

export type SupportingSectionKey = 'inventory' | 'visits' | 'revisit' | 'sla' | 'audit';

interface WorkflowProgressCardProps {
  steps: WorkflowProgressStep[];
  detail: ServiceJobDetail;
  onInspectSection?: (section: SupportingSectionKey) => void;
}

const STATUS_META: Record<
  WorkflowStepStatus,
  { label: string; textClass: string; nodeClass: string }
> = {
  pending: {
    label: 'Pending',
    textClass: 'text-slate-500',
    nodeClass: 'text-slate-400',
  },
  in_progress: {
    label: 'In progress',
    textClass: 'text-blue-700',
    nodeClass: 'text-blue-700',
  },
  completed: {
    label: 'Completed',
    textClass: 'text-emerald-700',
    nodeClass: 'text-emerald-700',
  },
  failed: {
    label: 'Failed',
    textClass: 'text-red-700',
    nodeClass: 'text-red-700',
  },
};

function StepIcon({ status }: { status: WorkflowStepStatus }) {
  const iconClass = 'h-3.5 w-3.5 shrink-0';
  switch (status) {
    case 'completed':
      return <CheckCircle2 className={iconClass} aria-hidden="true" />;
    case 'in_progress':
      return <Loader2 className={`${iconClass} animate-spin`} aria-hidden="true" />;
    case 'failed':
      return <XCircle className={iconClass} aria-hidden="true" />;
    case 'pending':
      return <Circle className={iconClass} aria-hidden="true" />;
  }
}

export function WorkflowProgressCard({
  steps,
  detail,
  onInspectSection,
}: WorkflowProgressCardProps) {
  const completedCount = steps.filter((step) => step.status === 'completed').length;
  const latestVisit = detail.visitReports[0] ?? null;
  const latestCheck = detail.latestInventoryCheck;
  const latestPr = detail.purchaseRequests[0] ?? null;
  const pendingPr = detail.purchaseRequests.find((pr) => pr.status === 'PENDING_APPROVAL') ?? null;
  const highlightedPr = pendingPr ?? latestPr;
  const openSlaAlert = detail.slaAlerts.find((alert) => alert.status === 'OPEN') ?? null;

  return (
    <section
      aria-label="Workflow progress and operational status"
      className="rounded-xl border border-slate-200 bg-white p-4 space-y-3.5"
    >
      {/* Workflow Stepper */}
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">Workflow progress</h2>
        <span className="font-mono text-xs font-medium text-slate-600 tabular-nums whitespace-nowrap">
          {completedCount}/{steps.length} done
        </span>
      </div>

      <ol className="space-y-2 border-t border-slate-100 pt-3">
        {steps.map((step, index) => {
          const meta = STATUS_META[step.status];
          const isLast = index === steps.length - 1;
          return (
            <li key={step.id} className="relative flex items-start gap-2.5">
              <div className="relative flex flex-col items-center pt-0.5">
                <span className={meta.nodeClass}>
                  <StepIcon status={step.status} />
                </span>
                {!isLast && (
                  <span
                    aria-hidden="true"
                    className={`mt-1 w-px flex-1 min-h-[14px] ${
                      step.status === 'completed' ? 'bg-emerald-200' : 'bg-slate-200'
                    }`}
                  />
                )}
              </div>

              <div className="min-w-0 flex-1 pb-0.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-medium text-slate-900 truncate">
                    {step.label}
                  </span>
                  <span className={`text-[11px] font-medium whitespace-nowrap ${meta.textClass}`}>
                    {meta.label}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 leading-snug line-clamp-2">
                  {step.detail}
                </p>
              </div>
            </li>
          );
        })}
      </ol>

      {/* Compact Operational Status Snapshot */}
      <div className="border-t border-slate-200 pt-3 space-y-2">
        <h3 className="text-xs font-semibold text-slate-700">Live job checkpoints</h3>

        <dl className="divide-y divide-slate-100 text-xs">
          {/* Visit report status */}
          <div className="py-2 first:pt-0">
            <button
              type="button"
              onClick={() => onInspectSection?.('visits')}
              className="flex w-full items-start justify-between gap-2 text-left group"
            >
              <div className="min-w-0">
                <dt className="text-[11px] text-slate-500">Visit report</dt>
                <dd className="mt-0.5 font-medium text-slate-900 truncate">
                  {latestVisit
                    ? `${latestVisit.id} · ${formatVisitOutcome(latestVisit.outcome)}`
                    : 'Not recorded yet'}
                </dd>
              </div>
              <ChevronRight
                className="mt-1 h-3.5 w-3.5 shrink-0 text-slate-400 group-hover:text-blue-700 transition-colors"
                aria-hidden="true"
              />
            </button>
          </div>

          {/* Inventory check status */}
          <div className="py-2">
            <button
              type="button"
              onClick={() => onInspectSection?.('inventory')}
              className="flex w-full items-start justify-between gap-2 text-left group"
            >
              <div className="min-w-0 space-y-0.5">
                <dt className="text-[11px] text-slate-500">Inventory check</dt>
                <dd className="flex flex-wrap items-center gap-x-2">
                  {latestCheck ? (
                    <>
                      <StockStatusText availability={latestCheck.availability} />
                      <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                        {latestCheck.availableQuantity}/{latestCheck.requiredQuantity} avail
                      </span>
                    </>
                  ) : (
                    <span className="font-medium text-slate-700">Not checked yet</span>
                  )}
                </dd>
              </div>
              <ChevronRight
                className="mt-1 h-3.5 w-3.5 shrink-0 text-slate-400 group-hover:text-blue-700 transition-colors"
                aria-hidden="true"
              />
            </button>
          </div>

          {/* Purchase request & manager approval status */}
          <div className="py-2">
            <button
              type="button"
              onClick={() => onInspectSection?.('inventory')}
              className="flex w-full items-start justify-between gap-2 text-left group"
            >
              <div className="min-w-0 space-y-0.5">
                <dt className="text-[11px] text-slate-500">Purchase approval</dt>
                <dd className="flex flex-wrap items-center gap-x-2">
                  {highlightedPr ? (
                    <>
                      <PurchaseStatusText status={highlightedPr.status} />
                      <span className="font-mono text-[11px] text-slate-700 tabular-nums">
                        {highlightedPr.id} · {formatInr(highlightedPr.totalAmountInr)}
                      </span>
                    </>
                  ) : (
                    <span className="font-medium text-slate-700">No request raised</span>
                  )}
                </dd>
              </div>
              <ChevronRight
                className="mt-1 h-3.5 w-3.5 shrink-0 text-slate-400 group-hover:text-blue-700 transition-colors"
                aria-hidden="true"
              />
            </button>
          </div>

          {/* Revisit scheduling status */}
          <div className="py-2">
            <button
              type="button"
              onClick={() => onInspectSection?.('revisit')}
              className="flex w-full items-start justify-between gap-2 text-left group"
            >
              <div className="min-w-0 space-y-0.5">
                <dt className="text-[11px] text-slate-500">Revisit scheduling</dt>
                <dd className="flex flex-wrap items-center gap-x-2">
                  {detail.revisit ? (
                    <>
                      <StatusText
                        label={formatRevisitStatus(detail.revisit.status)}
                        tone="success"
                      />
                      <span className="text-[11px] text-slate-700 truncate">
                        {detail.revisit.dateLabel} · {detail.revisit.timeWindow}
                      </span>
                    </>
                  ) : pendingPr ? (
                    <StatusText label="Blocked · Awaiting approval" tone="warning" />
                  ) : detail.job.status === 'COMPLETED' ? (
                    <StatusText label="Not needed" tone="neutral" />
                  ) : (
                    <span className="font-medium text-slate-700">Not scheduled</span>
                  )}
                </dd>
              </div>
              <ChevronRight
                className="mt-1 h-3.5 w-3.5 shrink-0 text-slate-400 group-hover:text-blue-700 transition-colors"
                aria-hidden="true"
              />
            </button>
          </div>

          {/* Compact SLA information */}
          <div className="pt-2 pb-0">
            <button
              type="button"
              onClick={() => onInspectSection?.('sla')}
              className="flex w-full items-start justify-between gap-2 text-left group"
            >
              <div className="min-w-0 space-y-0.5">
                <dt className="text-[11px] text-slate-500">SLA deadline</dt>
                <dd className="flex flex-wrap items-center gap-x-2">
                  {openSlaAlert ? (
                    <>
                      <SlaSeverityText severity={openSlaAlert.severity} />
                      <span className="font-mono text-[11px] font-medium text-red-700 tabular-nums">
                        {openSlaAlert.hoursRemaining.toFixed(1)}h left
                      </span>
                    </>
                  ) : (
                    <StatusText label="On track" tone="success" />
                  )}
                  <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                    Due {formatDateTime(detail.job.slaDeadlineIso)}
                  </span>
                </dd>
                {openSlaAlert && (
                  <p className="text-[11px] text-slate-600 leading-snug pt-0.5 line-clamp-2">
                    {openSlaAlert.delayReason}
                  </p>
                )}
              </div>
              <ChevronRight
                className="mt-1 h-3.5 w-3.5 shrink-0 text-slate-400 group-hover:text-blue-700 transition-colors"
                aria-hidden="true"
              />
            </button>
          </div>
        </dl>
      </div>
    </section>
  );
}
