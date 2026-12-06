import { AuditTimeline } from '@/src/components/domain/AuditTimeline';
import { VisitHistoryList } from '@/src/components/domain/VisitHistoryList';
import { Drawer } from '@/src/components/ui/Drawer';
import { ErrorState, LoadingSkeleton } from '@/src/components/ui/StateBlocks';
import {
  JobStatusText,
  PurchaseStatusText,
  StatusText,
  StockStatusText,
} from '@/src/components/ui/StatusText';
import { useAsyncResource } from '@/src/hooks/useAsyncResource';
import { dataServices } from '@/src/services';
import { formatDateTime, formatInr, formatRevisitStatus } from '@/src/utils/format';

interface JobDetailDrawerProps {
  jobId: string | null;
  onClose: () => void;
}

export function JobDetailDrawer({ jobId, onClose }: JobDetailDrawerProps) {
  const detailState = useAsyncResource(
    (signal) =>
      jobId ? dataServices.jobs.getJobDetail(jobId, { signal }) : Promise.resolve(null),
    [jobId],
  );

  return (
    <Drawer
      open={jobId !== null}
      onClose={onClose}
      title={detailState.data?.job.title ?? 'Service job details'}
      subtitle={jobId ?? undefined}
    >
      {detailState.status === 'loading' && <LoadingSkeleton rows={3} variant="list" />}

      {detailState.status === 'error' && (
        <ErrorState
          title="Unable to inspect job"
          message={detailState.error ?? 'Could not load job details.'}
          onRetry={detailState.reload}
        />
      )}

      {detailState.status === 'success' && detailState.data && (
        <div className="space-y-6 text-sm">
          <div className="space-y-2 border-b border-slate-100 pb-4">
            <JobStatusText status={detailState.data.job.status} />
            <p className="text-slate-700 leading-relaxed">{detailState.data.job.reportedIssue}</p>
          </div>

          <dl className="grid grid-cols-2 gap-4">
            <div>
              <dt className="text-xs text-slate-500">Customer</dt>
              <dd className="mt-0.5 font-medium text-slate-900">
                {detailState.data.job.customer.name}
              </dd>
              <dd className="text-xs font-mono text-slate-600 tabular-nums">
                {detailState.data.job.customer.phone}
              </dd>
              <dd className="text-xs text-slate-500">{detailState.data.job.customer.locality}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Assigned Technician</dt>
              <dd className="mt-0.5 font-medium text-slate-900">
                {detailState.data.job.assignedTechnician.name}
              </dd>
              <dd className="text-xs text-slate-500">
                {detailState.data.job.assignedTechnician.zone}
              </dd>
            </div>
          </dl>

          <div className="border-t border-slate-100 pt-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-900">Visit history</h3>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {detailState.data.visitReports.length}
              </span>
            </div>
            <VisitHistoryList reports={detailState.data.visitReports} compact />
          </div>

          {detailState.data.latestInventoryCheck && (
            <div className="border-t border-slate-100 pt-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-900">Inventory check</h3>
                <StockStatusText
                  availability={detailState.data.latestInventoryCheck.availability}
                />
              </div>
              <p className="text-slate-800">{detailState.data.latestInventoryCheck.partName}</p>
              <p className="text-xs text-slate-500 font-mono tabular-nums">
                {detailState.data.latestInventoryCheck.partId} · Req{' '}
                {detailState.data.latestInventoryCheck.requiredQuantity} · Avail{' '}
                {detailState.data.latestInventoryCheck.availableQuantity} · Shortage{' '}
                {detailState.data.latestInventoryCheck.shortageQuantity}
              </p>
            </div>
          )}

          {detailState.data.purchaseRequests.length > 0 && (
            <div className="border-t border-slate-100 pt-4 space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-900">Linked procurement</h3>
              {detailState.data.purchaseRequests.map((pr) => (
                <div key={pr.id} className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-medium text-slate-900">
                      {pr.id}
                      {pr.visitReportId ? ` · ${pr.visitReportId}` : ''}
                    </span>
                    <PurchaseStatusText status={pr.status} />
                  </div>
                  <p className="text-xs text-slate-600 tabular-nums">
                    {pr.partName} · Order qty {pr.shortageQuantity} · {formatInr(pr.totalAmountInr)}
                  </p>
                  {pr.decidedByManagerName && (
                    <p className="text-xs text-slate-500">
                      {pr.decidedByManagerName}
                      {pr.decisionNote ? `: ${pr.decisionNote}` : ''}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}

          {detailState.data.revisit && (
            <div className="border-t border-slate-100 pt-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-900">Scheduled revisit</h3>
                <StatusText
                  label={formatRevisitStatus(detailState.data.revisit.status)}
                  tone="success"
                />
              </div>
              <dl className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <dt className="text-slate-500">Date & time</dt>
                  <dd className="mt-0.5 font-medium text-slate-900 tabular-nums">
                    {detailState.data.revisit.dateLabel} · {detailState.data.revisit.timeWindow}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Technician</dt>
                  <dd className="mt-0.5 font-medium text-slate-900">
                    {detailState.data.revisit.technicianName}
                  </dd>
                </div>
              </dl>
              <p className="text-xs text-slate-500 tabular-nums">
                <span className="font-mono text-slate-700">{detailState.data.revisit.id}</span> ·
                Scheduled {formatDateTime(detailState.data.revisit.scheduledAtIso)} · Synthetic
                customer confirmation (demo only)
              </p>
              {detailState.data.revisit.notes && (
                <p className="text-xs text-slate-600">{detailState.data.revisit.notes}</p>
              )}
            </div>
          )}

          <div className="border-t border-slate-100 pt-4 space-y-3">
            <h3 className="text-xs font-semibold text-slate-900">Audit trail</h3>
            <AuditTimeline entries={detailState.data.auditTrail} />
          </div>
        </div>
      )}
    </Drawer>
  );
}
