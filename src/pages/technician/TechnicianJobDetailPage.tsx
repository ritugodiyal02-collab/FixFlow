import { ArrowLeft, MicOff, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '@/src/auth/AuthContext';
import { AuditTimeline } from '@/src/components/domain/AuditTimeline';
import { Button } from '@/src/components/ui/Button';
import { ErrorState, FeedbackBanner, LoadingSkeleton } from '@/src/components/ui/StateBlocks';
import {
  JobStatusText,
  PurchaseStatusText,
  StockStatusText,
} from '@/src/components/ui/StatusText';
import { appConfig } from '@/src/config/env';
import { useAsyncResource } from '@/src/hooks/useAsyncResource';
import { dataServices } from '@/src/services';
import {
  formatApplianceCategory,
  formatCurrentTime,
  formatDateTime,
  formatInr,
  formatPriority,
} from '@/src/utils/format';

export function TechnicianJobDetailPage() {
  const { user } = useAuth();
  const { jobId = '' } = useParams<{ jobId: string }>();
  const [lastRefreshed, setLastRefreshed] = useState<string | null>(null);

  const { status, data: detail, error, reload } = useAsyncResource(
    (signal) => dataServices.jobs.getJobDetail(jobId, { signal }),
    [jobId],
  );

  function handleRefresh() {
    reload();
    setLastRefreshed(formatCurrentTime());
  }

  const isAssignedToCurrentUser =
    detail && user ? detail.job.assignedTechnician.id === user.id : true;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <Link
          to="/technician/jobs"
          className="inline-flex min-h-[40px] items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 transition-colors"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Back to assigned jobs</span>
        </Link>

        <Button
          variant="secondary"
          size="sm"
          onClick={handleRefresh}
          disabled={status === 'loading'}
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Refresh</span>
        </Button>
      </div>

      {lastRefreshed && status === 'success' && (
        <FeedbackBanner
          tone="success"
          title={`Job details refreshed at ${lastRefreshed}`}
          description="Displaying synthetic Phase 1 records from the isolated mock service layer."
        />
      )}

      {status === 'loading' && <LoadingSkeleton variant="detail" />}

      {status === 'error' && (
        <ErrorState
          title="Service job unavailable"
          message={error ?? 'Could not load this job record.'}
          onRetry={reload}
          secondaryAction={
            <Link
              to="/technician/jobs"
              className="inline-flex min-h-[44px] sm:min-h-[38px] items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
            >
              Return to job list
            </Link>
          }
        />
      )}

      {status === 'success' && detail && (
        <>
          {!isAssignedToCurrentUser && (
            <FeedbackBanner
              tone="warning"
              title={`Assigned to ${detail.job.assignedTechnician.name}`}
              description="This record belongs to another technician in the mock dataset. Server-side access control will restrict cross-technician job access in Phase 2."
            />
          )}

          {/* Primary job header */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
              <span className="font-mono font-medium text-slate-900">{detail.job.id}</span>
              <span aria-hidden="true">·</span>
              <span>{formatApplianceCategory(detail.job.appliance.category)}</span>
              <span aria-hidden="true">·</span>
              <span>{formatPriority(detail.job.priority)} priority</span>
              <span aria-hidden="true">·</span>
              <JobStatusText status={detail.job.status} />
            </div>

            <h1 className="mt-2 text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {detail.job.title}
            </h1>
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
              {detail.job.reportedIssue}
            </p>

            <dl className="mt-5 grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2 lg:grid-cols-4 text-sm">
              <div>
                <dt className="text-xs text-slate-500">Appliance</dt>
                <dd className="mt-0.5 font-medium text-slate-900">
                  {detail.job.appliance.brand} {detail.job.appliance.modelNumber}
                </dd>
                <dd className="text-xs text-slate-500">{detail.job.appliance.capacityLabel}</dd>
              </div>

              <div>
                <dt className="text-xs text-slate-500">Customer & Location</dt>
                <dd className="mt-0.5 font-medium text-slate-900">{detail.job.customer.name}</dd>
                <dd className="text-xs text-slate-500">{detail.job.customer.addressLine}</dd>
              </div>

              <div>
                <dt className="text-xs text-slate-500">Scheduled Window</dt>
                <dd className="mt-0.5 font-medium text-slate-900 tabular-nums">
                  {detail.job.scheduledSlot}
                </dd>
                <dd className="text-xs text-slate-500">
                  Preferred revisit: {detail.job.customer.preferredWindow}
                </dd>
              </div>

              <div>
                <dt className="text-xs text-slate-500">SLA Deadline</dt>
                <dd className="mt-0.5 font-mono text-sm font-medium text-slate-900 tabular-nums">
                  {formatDateTime(detail.job.slaDeadlineIso)}
                </dd>
                <dd className="text-xs text-slate-500">
                  Updated {formatDateTime(detail.job.updatedAtIso)}
                </dd>
              </div>
            </dl>
          </section>

          <div className="grid gap-6 lg:grid-cols-3 items-start">
            {/* Left primary column: Persisted workflow state */}
            <div className="space-y-6 lg:col-span-2">
              {/* Visit reports */}
              <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
                <h2 className="text-base font-semibold text-slate-900">Recorded visit reports</h2>
                {detail.visitReports.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-500">
                    No visit report has been submitted for this job yet.
                  </p>
                ) : (
                  <div className="mt-4 divide-y divide-slate-100">
                    {detail.visitReports.map((report) => (
                      <div key={report.id} className="py-3 first:pt-0 last:pb-0 space-y-2 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                          <span className="font-mono font-medium text-slate-800">
                            {report.id} · Outcome: {report.outcome}
                          </span>
                          <time className="font-mono tabular-nums">
                            {formatDateTime(report.recordedAtIso)}
                          </time>
                        </div>
                        <p className="text-slate-800">
                          <span className="font-medium text-slate-900">Work performed: </span>
                          {report.workPerformed}
                        </p>
                        <p className="text-slate-700">
                          <span className="font-medium text-slate-900">Diagnosis: </span>
                          {report.diagnosis}
                        </p>
                        {report.requiredPartSku && (
                          <p className="text-xs text-slate-600">
                            Required part:{' '}
                            <span className="font-mono font-medium text-slate-800">
                              {report.requiredPartSku}
                            </span>{' '}
                            — {report.requiredPartName} (Qty {report.requiredQuantity ?? 1})
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Inventory & procurement records */}
              <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Inventory & procurement status
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Shows persisted inventory checks and manager-gated purchase requests.
                  </p>
                </div>

                {detail.latestInventoryCheck ? (
                  <div className="border-t border-slate-100 pt-4 text-sm space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-slate-900">
                        {detail.latestInventoryCheck.partName}
                      </span>
                      <StockStatusText availability={detail.latestInventoryCheck.availability} />
                    </div>
                    <p className="text-xs text-slate-600">
                      <span className="font-mono">{detail.latestInventoryCheck.partSku}</span> · Qty
                      on hand:{' '}
                      <span className="font-mono tabular-nums font-medium text-slate-900">
                        {detail.latestInventoryCheck.quantityOnHand}
                      </span>{' '}
                      · {detail.latestInventoryCheck.warehouseLocation}
                    </p>
                  </div>
                ) : (
                  <p className="border-t border-slate-100 pt-4 text-sm text-slate-500">
                    No inventory lookup recorded yet.
                  </p>
                )}

                {detail.purchaseRequests.length > 0 && (
                  <div className="border-t border-slate-100 pt-4 divide-y divide-slate-100">
                    {detail.purchaseRequests.map((pr) => (
                      <div key={pr.id} className="py-3 first:pt-0 last:pb-0 space-y-1.5 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-xs font-medium text-slate-900">
                            {pr.id} · {pr.partSku}
                          </span>
                          <PurchaseStatusText status={pr.status} />
                        </div>
                        <p className="text-slate-800">{pr.partName}</p>
                        <p className="text-xs text-slate-600 tabular-nums">
                          Qty {pr.quantity} · Estimate {formatInr(pr.totalAmountInr)} · Supplier:{' '}
                          {pr.quote.supplierName}
                        </p>
                        {pr.decisionNote && (
                          <p className="text-xs text-slate-600">
                            Manager note ({pr.decidedByManagerName}): {pr.decisionNote}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Audit trail */}
              <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
                <h2 className="text-base font-semibold text-slate-900">Workflow audit trail</h2>
                <div className="mt-4">
                  <AuditTimeline entries={detail.auditTrail} />
                </div>
              </section>
            </div>

            {/* Right column: Voice reporting readiness & revisit summary */}
            <div className="space-y-6">
              <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Voice visit reporting</h2>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                    Realtime Hindi and English voice reporting will connect to the Python + FastAPI
                    + Google ADK backend using Gemini Live API in Phase 3.
                  </p>
                </div>

                <Button variant="primary" disabled className="w-full">
                  <MicOff className="h-4 w-4" aria-hidden="true" />
                  <span>Voice session available in Phase 3</span>
                </Button>

                <dl className="border-t border-slate-100 pt-3 text-xs text-slate-500 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <dt>Target WebSocket</dt>
                    <dd className="font-mono truncate max-w-[180px] text-slate-700">
                      {appConfig.wsBaseUrl}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt>Data source</dt>
                    <dd className="font-medium text-slate-700">Mock layer (read-only)</dd>
                  </div>
                </dl>
              </section>

              <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                <h2 className="text-base font-semibold text-slate-900">Revisit coordination</h2>
                {detail.revisit ? (
                  <div className="space-y-2 text-sm">
                    <p className="font-medium text-slate-900 tabular-nums">
                      {detail.revisit.proposedWindow}
                    </p>
                    <p className="text-xs text-slate-600">
                      Status: {detail.revisit.status} · Technician{' '}
                      {detail.revisit.technicianConfirmed ? 'confirmed' : 'pending'} · Customer{' '}
                      {detail.revisit.customerConfirmed ? 'confirmed' : 'pending'}
                    </p>
                    {detail.revisit.notes && (
                      <p className="text-xs text-slate-600 leading-relaxed">
                        {detail.revisit.notes}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-sm text-slate-500">
                    No revisit scheduled yet. Revisit slots unlock once required parts are in stock
                    or manager approval is recorded.
                  </p>
                )}
              </section>

              {detail.slaAlerts.some((alert) => alert.status === 'OPEN') && (
                <FeedbackBanner
                  tone="warning"
                  title="Open SLA alert on this job"
                  description={
                    detail.slaAlerts.find((alert) => alert.status === 'OPEN')?.delayReason
                  }
                />
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
