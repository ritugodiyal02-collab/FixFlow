import { ArrowLeft, ClipboardPlus, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '@/src/auth/AuthContext';
import { AuditTimeline } from '@/src/components/domain/AuditTimeline';
import { VisitHistoryList } from '@/src/components/domain/VisitHistoryList';
import { VisitReportDrawer } from '@/src/components/domain/VisitReportDrawer';
import { VoiceReportingCard } from '@/src/components/domain/VoiceReportingCard';
import { Button } from '@/src/components/ui/Button';
import { ErrorState, FeedbackBanner, LoadingSkeleton } from '@/src/components/ui/StateBlocks';
import {
  JobStatusText,
  PurchaseStatusText,
  StockStatusText,
} from '@/src/components/ui/StatusText';
import { useAsyncResource } from '@/src/hooks/useAsyncResource';
import { dataServices } from '@/src/services';
import type { SubmitVisitReportResult } from '@/src/types/domain';
import {
  formatApplianceCategory,
  formatCurrentTime,
  formatDateTime,
  formatInr,
  formatJobStatus,
  formatPriority,
  formatVisitOutcome,
  formatWarrantyStatus,
} from '@/src/utils/format';

export function TechnicianJobDetailPage() {
  const { user } = useAuth();
  const { jobId = '' } = useParams<{ jobId: string }>();
  const [lastRefreshed, setLastRefreshed] = useState<string | null>(null);
  const [reportDrawerOpen, setReportDrawerOpen] = useState(false);
  const [lastSubmission, setLastSubmission] = useState<SubmitVisitReportResult | null>(null);

  const { status, data: detail, error, reload } = useAsyncResource(
    (signal) => dataServices.jobs.getJobDetail(jobId, { signal }),
    [jobId],
  );

  function handleRefresh() {
    setLastSubmission(null);
    reload();
    setLastRefreshed(formatCurrentTime());
  }

  function handleVisitSubmitted(result: SubmitVisitReportResult) {
    setReportDrawerOpen(false);
    setLastRefreshed(null);
    setLastSubmission(result);
    reload();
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

      {lastSubmission && status === 'success' && (
        <FeedbackBanner
          tone="success"
          title={`Visit report ${lastSubmission.visitReport.id} recorded (${formatVisitOutcome(lastSubmission.visitReport.outcome)})`}
          description={(() => {
            const parts: string[] = [
              `Job ${lastSubmission.jobDetail.job.id} status is now ${formatJobStatus(lastSubmission.jobDetail.job.status)}.`,
            ];
            if (lastSubmission.inventoryCheck) {
              const check = lastSubmission.inventoryCheck;
              if (check.shortageQuantity === 0) {
                parts.push(
                  `Inventory check: ${check.availableQuantity} unit(s) available for ${check.requiredQuantity} required — sufficient stock (no purchase request needed).`,
                );
              } else if (lastSubmission.duplicatePurchaseRequestPrevented && lastSubmission.purchaseRequest) {
                parts.push(
                  `Inventory shortage of ${check.shortageQuantity} unit(s) (${check.availableQuantity} available / ${check.requiredQuantity} required). Existing pending request ${lastSubmission.purchaseRequest.id} already covers this part.`,
                );
              } else if (lastSubmission.purchaseRequest) {
                parts.push(
                  `Inventory shortage of ${check.shortageQuantity} unit(s) (${check.availableQuantity} available / ${check.requiredQuantity} required). Created purchase request ${lastSubmission.purchaseRequest.id} (${formatInr(lastSubmission.purchaseRequest.totalAmountInr)}) for manager approval.`,
                );
              }
            }
            parts.push('Saved to shared in-memory mock state only (not persisted to Firestore/FastAPI).');
            return parts.join(' ');
          })()}
        />
      )}

      {lastRefreshed && status === 'success' && (
        <FeedbackBanner
          tone="success"
          title={`Job details refreshed at ${lastRefreshed}`}
          description="Displaying synthetic session records from the isolated mock service layer."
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
              description="This record belongs to another technician in the mock dataset. Server-side access control will restrict cross-technician job access once backend authentication is connected."
            />
          )}

          {/* Primary job header */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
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
                  <span className="font-medium text-slate-800">Reported complaint: </span>
                  {detail.job.reportedIssue}
                </p>
              </div>

              <div className="shrink-0">
                <Button
                  variant="primary"
                  size="md"
                  onClick={() => setReportDrawerOpen(true)}
                  className="w-full sm:w-auto"
                >
                  <ClipboardPlus className="h-4 w-4" aria-hidden="true" />
                  <span>Start Visit Report</span>
                </Button>
              </div>
            </div>

            <dl className="mt-5 grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2 lg:grid-cols-5 text-sm">
              <div>
                <dt className="text-xs text-slate-500">Customer & Contact</dt>
                <dd className="mt-0.5 font-medium text-slate-900">{detail.job.customer.name}</dd>
                <dd className="text-xs font-mono text-slate-600 tabular-nums">
                  {detail.job.customer.phone}
                </dd>
              </div>

              <div>
                <dt className="text-xs text-slate-500">Service Location</dt>
                <dd className="mt-0.5 font-medium text-slate-900">
                  {detail.job.customer.locality}, {detail.job.customer.city}
                </dd>
                <dd className="text-xs text-slate-500">{detail.job.customer.addressLine}</dd>
              </div>

              <div>
                <dt className="text-xs text-slate-500">Appliance</dt>
                <dd className="mt-0.5 font-medium text-slate-900">
                  {detail.job.appliance.brand} {detail.job.appliance.modelNumber}
                </dd>
                <dd className="text-xs text-slate-500">
                  {formatApplianceCategory(detail.job.appliance.category)} ·{' '}
                  {detail.job.appliance.capacityLabel} ·{' '}
                  {formatWarrantyStatus(detail.job.appliance.warrantyStatus)}
                </dd>
              </div>

              <div>
                <dt className="text-xs text-slate-500">Assigned Technician</dt>
                <dd className="mt-0.5 font-medium text-slate-900">
                  {detail.job.assignedTechnician.name}
                </dd>
                <dd className="text-xs text-slate-500">
                  {detail.job.assignedTechnician.zone} · {detail.job.scheduledSlot}
                </dd>
              </div>

              <div>
                <dt className="text-xs text-slate-500">Priority & SLA Deadline</dt>
                <dd className="mt-0.5 font-mono text-sm font-medium text-slate-900 tabular-nums">
                  {formatDateTime(detail.job.slaDeadlineIso)}
                </dd>
                <dd className="text-xs text-slate-500">
                  {formatPriority(detail.job.priority)} priority · Updated{' '}
                  {formatDateTime(detail.job.updatedAtIso)}
                </dd>
              </div>
            </dl>
          </section>

          <div className="grid gap-6 lg:grid-cols-3 items-start">
            {/* Left primary column: Visit history, inventory/procurement & audit trail */}
            <div className="space-y-6 lg:col-span-2">
              {/* Visit history */}
              <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">Visit history</h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Previous and newly submitted technician visit reports for this job.
                    </p>
                  </div>
                  <span className="font-mono text-xs text-slate-500 tabular-nums">
                    {detail.visitReports.length}{' '}
                    {detail.visitReports.length === 1 ? 'visit' : 'visits'}
                  </span>
                </div>

                <div className="mt-4 border-t border-slate-100 pt-4">
                  <VisitHistoryList reports={detail.visitReports} />
                </div>
              </section>

              {/* Inventory & procurement records */}
              <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Inventory & procurement status
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Automatic warehouse stock check (non-deducting) and manager-gated purchase
                    requests.
                  </p>
                </div>

                {detail.latestInventoryCheck ? (
                  <div className="border-t border-slate-100 pt-4 text-sm space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-slate-900">
                        {detail.latestInventoryCheck.partName}
                      </span>
                      <StockStatusText availability={detail.latestInventoryCheck.availability} />
                    </div>

                    <p className="text-xs text-slate-600">
                      <span className="font-mono font-medium text-slate-800">
                        {detail.latestInventoryCheck.partId}
                      </span>{' '}
                      · {detail.latestInventoryCheck.warehouseLocation} · Checked{' '}
                      <span className="font-mono tabular-nums">
                        {formatDateTime(detail.latestInventoryCheck.checkedAtIso)}
                      </span>
                      {detail.latestInventoryCheck.visitReportId && (
                        <>
                          {' '}
                          · Visit{' '}
                          <span className="font-mono">
                            {detail.latestInventoryCheck.visitReportId}
                          </span>
                        </>
                      )}
                    </p>

                    <dl className="grid grid-cols-3 gap-3 rounded-lg border border-slate-100 bg-slate-50/60 px-3.5 py-2.5 text-xs">
                      <div>
                        <dt className="text-slate-500">Required</dt>
                        <dd className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                          {detail.latestInventoryCheck.requiredQuantity}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Available</dt>
                        <dd className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                          {detail.latestInventoryCheck.availableQuantity}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Shortage</dt>
                        <dd
                          className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${
                            detail.latestInventoryCheck.shortageQuantity > 0
                              ? 'text-red-700'
                              : 'text-emerald-700'
                          }`}
                        >
                          {detail.latestInventoryCheck.shortageQuantity}
                        </dd>
                      </div>
                    </dl>

                    <p className="text-xs text-slate-600">
                      {detail.latestInventoryCheck.shortageQuantity === 0
                        ? 'Sufficient stock is available in depot inventory. No purchase request is required (stock is not deducted at visit check).'
                        : `Shortage of ${detail.latestInventoryCheck.shortageQuantity} unit(s) identified. Manager approval is required before procurement (stock is not deducted at visit check).`}
                    </p>
                  </div>
                ) : (
                  <p className="border-t border-slate-100 pt-4 text-sm text-slate-500">
                    No inventory check recorded yet. Submitting an incomplete visit report with a
                    required spare part automatically runs an inventory check.
                  </p>
                )}

                {detail.purchaseRequests.length > 0 && (
                  <div className="border-t border-slate-100 pt-4 divide-y divide-slate-100">
                    {detail.purchaseRequests.map((pr) => (
                      <div key={pr.id} className="py-3 first:pt-0 last:pb-0 space-y-1.5 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-xs font-medium text-slate-900">
                            {pr.id} · {pr.partId}
                            {pr.visitReportId ? ` · ${pr.visitReportId}` : ''}
                          </span>
                          <PurchaseStatusText status={pr.status} />
                        </div>
                        <p className="text-slate-800">{pr.partName}</p>
                        <p className="text-xs text-slate-600 tabular-nums">
                          Order qty {pr.shortageQuantity} (Req {pr.requiredQuantity} · Avail{' '}
                          {pr.availableQuantity}) · Unit {formatInr(pr.quote.unitPriceInr)} · Est.{' '}
                          <span className="font-mono font-medium text-slate-900">
                            {formatInr(pr.totalAmountInr)}
                          </span>
                        </p>
                        <p className="text-xs text-slate-500">
                          Supplier: {pr.quote.supplierName} · Ref{' '}
                          <span className="font-mono">{pr.quote.quoteReference}</span>
                        </p>
                        {pr.decidedByManagerName && (
                          <p className="text-xs text-slate-600">
                            {pr.status === 'APPROVED' ? 'Approved' : 'Rejected'} by{' '}
                            <span className="font-medium text-slate-900">
                              {pr.decidedByManagerName}
                            </span>
                            {pr.decidedAtIso ? ` (${formatDateTime(pr.decidedAtIso)})` : ''}
                            {pr.decisionNote
                              ? ` · ${pr.status === 'REJECTED' ? 'Rejection reason' : 'Note'}: ${pr.decisionNote}`
                              : '.'}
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

            {/* Right column: Voice placeholder, revisit coordination & SLA alerts */}
            <div className="space-y-6">
              <VoiceReportingCard jobId={detail.job.id} onVisitRecorded={reload} />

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

          <VisitReportDrawer
            open={reportDrawerOpen}
            job={detail.job}
            technicianId={user?.id ?? detail.job.assignedTechnician.id}
            technicianName={user?.displayName ?? detail.job.assignedTechnician.name}
            onClose={() => setReportDrawerOpen(false)}
            onSubmitted={handleVisitSubmitted}
          />
        </>
      )}
    </div>
  );
}

