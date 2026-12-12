import { Check, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { appConfig } from '@/src/config/env';
import { useAuth } from '@/src/auth/AuthContext';
import { Button } from '@/src/components/ui/Button';
import { Drawer } from '@/src/components/ui/Drawer';
import { FeedbackBanner } from '@/src/components/ui/StateBlocks';
import { JobStatusText, PurchaseStatusText } from '@/src/components/ui/StatusText';
import { useAsyncResource } from '@/src/hooks/useAsyncResource';
import { ApiError, dataServices } from '@/src/services';
import { validateRejectionReason } from '@/src/services/inventoryProcurement';
import type {
  DecidePurchaseRequestResult,
  PurchaseDecisionAction,
  PurchaseRequest,
} from '@/src/types/domain';
import { formatDateTime, formatInr } from '@/src/utils/format';

interface PurchaseRequestDrawerProps {
  request: PurchaseRequest | null;
  onClose: () => void;
  onDecisionComplete: (result: DecidePurchaseRequestResult) => void;
}

export function PurchaseRequestDrawer({
  request,
  onClose,
  onDecisionComplete,
}: PurchaseRequestDrawerProps) {
  const { user } = useAuth();
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const [submittingAction, setSubmittingAction] = useState<PurchaseDecisionAction | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);

  const jobDetailState = useAsyncResource(
    (signal) =>
      request ? dataServices.jobs.getJobDetail(request.jobId, { signal }) : Promise.resolve(null),
    [request?.id, request?.jobId, request?.status],
  );

  useEffect(() => {
    setNote('');
    setNoteError(null);
    setDecisionError(null);
    setSubmittingAction(null);
  }, [request?.id]);

  const isManager = user?.role === 'manager';
  const isPending = request?.status === 'PENDING_APPROVAL';
  const isBusy = submittingAction !== null;

  async function handleDecision(decision: PurchaseDecisionAction) {
    if (!request || !user) {
      return;
    }

    setDecisionError(null);

    if (decision === 'REJECT') {
      const reasonValidationError = validateRejectionReason(note);
      if (reasonValidationError) {
        setNoteError(reasonValidationError);
        return;
      }
    }
    setNoteError(null);

    setSubmittingAction(decision);

    try {
      const result = await dataServices.approvals.decidePurchaseRequest(request.id, {
        decision,
        actor: {
          id: user.id,
          name: user.displayName,
          role: user.role,
        },
        note: note.trim() || undefined,
      });
      onDecisionComplete(result);
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.code === 'VALIDATION_ERROR' &&
        error.details &&
        typeof (error.details as { note?: unknown }).note === 'string'
      ) {
        setNoteError((error.details as { note: string }).note);
      } else {
        setDecisionError(
          error instanceof Error ? error.message : 'Unable to record approval decision.',
        );
      }
    } finally {
      setSubmittingAction(null);
    }
  }

  return (
    <Drawer
      open={request !== null}
      onClose={isBusy ? () => undefined : onClose}
      title={request?.partName ?? 'Purchase Request'}
      subtitle={
        request
          ? `${request.id} · ${request.jobId}${request.visitReportId ? ` · ${request.visitReportId}` : ''}`
          : undefined
      }
    >
      {request && (
        <div className="space-y-5 text-sm">
          {/* Status & estimated total */}
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <PurchaseStatusText status={request.status} />
            <div className="text-right">
              <p className="font-mono text-lg font-semibold text-slate-900 tabular-nums">
                {formatInr(request.totalAmountInr)}
              </p>
              <p className="text-xs text-slate-500 font-mono tabular-nums">
                {request.shortageQuantity} × {formatInr(request.quote.unitPriceInr)}
              </p>
            </div>
          </div>

          {/* Quantities summary */}
          <dl className="grid grid-cols-3 gap-3 rounded-lg border border-slate-100 bg-slate-50/70 px-3.5 py-3 text-xs">
            <div>
              <dt className="text-slate-500">Required</dt>
              <dd className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                {request.requiredQuantity}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Available</dt>
              <dd className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                {request.availableQuantity}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Order (Shortage)</dt>
              <dd className="mt-0.5 font-mono text-sm font-semibold text-amber-700 tabular-nums">
                {request.shortageQuantity}
              </dd>
            </div>
          </dl>

          {/* Part & compatibility details */}
          <dl className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-xs text-slate-500">Part ID / SKU</dt>
              <dd className="mt-0.5 font-mono text-xs font-medium text-slate-900">
                {request.partId}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Compatibility Check</dt>
              <dd
                className={`mt-0.5 font-medium ${
                  request.compatibilityVerified ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {request.compatibilityVerified
                  ? 'Verified against appliance model'
                  : 'Compatibility not confirmed'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Appliance</dt>
              <dd className="mt-0.5 text-slate-800">{request.applianceSummary}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Compatible Models</dt>
              <dd className="mt-0.5 text-xs text-slate-700">
                {request.compatibleModels.length > 0
                  ? request.compatibleModels.join(', ')
                  : 'Not listed in depot catalog'}
              </dd>
            </div>
          </dl>

          {/* Associated service job & technician context */}
          <div className="border-t border-slate-100 pt-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-900">
                Associated service job & technician
              </h3>
              {jobDetailState.data && <JobStatusText status={jobDetailState.data.job.status} />}
            </div>
            <p className="font-medium text-slate-900">{request.jobTitle}</p>
            <dl className="grid grid-cols-2 gap-3 pt-1 text-xs">
              <div>
                <dt className="text-slate-500">Requested By</dt>
                <dd className="mt-0.5 font-medium text-slate-800">
                  {request.requestedByTechnicianName}
                </dd>
                {jobDetailState.data && (
                  <dd className="text-slate-500">
                    {jobDetailState.data.job.assignedTechnician.zone}
                  </dd>
                )}
              </div>
              <div>
                <dt className="text-slate-500">Requested At</dt>
                <dd className="mt-0.5 font-mono text-slate-700 tabular-nums">
                  {formatDateTime(request.requestedAtIso)}
                </dd>
                {jobDetailState.data && (
                  <dd className="text-slate-500">
                    {jobDetailState.data.job.customer.name} ·{' '}
                    {jobDetailState.data.job.customer.locality}
                  </dd>
                )}
              </div>
            </dl>
          </div>

          {/* Supplier quote */}
          <div className="border-t border-slate-100 pt-4 space-y-1.5">
            <h3 className="text-xs font-semibold text-slate-900">Synthetic supplier quote</h3>
            <p className="text-slate-800 font-medium">{request.quote.supplierName}</p>
            <p className="text-xs text-slate-600 font-mono tabular-nums">
              Ref {request.quote.quoteReference} · Unit {formatInr(request.quote.unitPriceInr)} ·
              Est. {request.quote.estimatedLeadTimeDays} day lead time
            </p>
            {request.quote.supplierContact && (
              <p className="text-xs text-slate-500 font-mono">{request.quote.supplierContact}</p>
            )}
          </div>

          {/* Recorded decision (for APPROVED / REJECTED requests) */}
          {!isPending && (
            <div className="border-t border-slate-100 pt-4 space-y-2">
              <h3 className="text-xs font-semibold text-slate-900">Recorded manager decision</h3>
              <p className="text-xs text-slate-600 tabular-nums">
                {request.status === 'APPROVED' ? 'Approved' : 'Rejected'} by{' '}
                <span className="font-medium text-slate-900">
                  {request.decidedByManagerName ?? 'Service Manager'}
                </span>
                {request.decidedAtIso ? ` on ${formatDateTime(request.decidedAtIso)}` : ''}
              </p>
              {request.decisionNote && (
                <p className="text-slate-700 leading-relaxed">
                  <span className="font-medium text-slate-900">
                    {request.status === 'REJECTED' ? 'Rejection reason: ' : 'Approval note: '}
                  </span>
                  {request.decisionNote}
                </p>
              )}
              <p className="text-xs text-slate-500">
                Recorded in the mock workflow only; no real purchase order or payment has been
                executed.
              </p>
            </div>
          )}

          {/* Manager decision controls (only for PENDING_APPROVAL requests) */}
          {isPending && (
            <div className="border-t border-slate-200 pt-4 space-y-3.5">
              {decisionError && (
                <FeedbackBanner
                  tone="error"
                  title="Decision could not be recorded"
                  description={decisionError}
                />
              )}

              {!isManager ? (
                <FeedbackBanner
                  tone="warning"
                  title="Manager authorisation required"
                  description="Only an authorised service manager can approve or reject spare-part purchase requests."
                />
              ) : (
                <>
                  <div>
                    <label
                      htmlFor="pr-decision-note"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Decision note / rejection reason{' '}
                      <span className="font-normal text-slate-500">
                        (optional for Approve, required for Reject)
                      </span>
                    </label>
                    <textarea
                      id="pr-decision-note"
                      rows={2}
                      value={note}
                      disabled={isBusy}
                      aria-invalid={Boolean(noteError)}
                      onChange={(event) => {
                        setNote(event.target.value);
                        if (noteError) {
                          setNoteError(null);
                        }
                      }}
                      placeholder="Optional note when approving, or required reason when rejecting..."
                      className={`mt-1.5 w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none disabled:bg-slate-50 ${
                        noteError
                          ? 'border-red-500 focus:border-red-600'
                          : 'border-slate-300 focus:border-blue-700'
                      }`}
                    />
                    {noteError && <p className="mt-1 text-xs text-red-700">{noteError}</p>}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <Button
                      variant="primary"
                      disabled={isBusy}
                      onClick={() => handleDecision('APPROVE')}
                    >
                      <Check className="h-4 w-4" aria-hidden="true" />
                      <span>{submittingAction === 'APPROVE' ? 'Approving...' : 'Approve'}</span>
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={isBusy}
                      onClick={() => handleDecision('REJECT')}
                      className="border-red-200 text-red-700 hover:bg-red-50 hover:border-red-300"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                      <span>{submittingAction === 'REJECT' ? 'Rejecting...' : 'Reject'}</span>
                    </Button>
                  </div>

                  {appConfig.dataSourceMode !== 'backend' && (
                    <FeedbackBanner
                      tone="info"
                      title="Mock approval workflow (pending backend integration)"
                      description="Approving or rejecting updates the shared in-memory prototype store and audit trail only. It does not execute an actual supplier purchase order, payment, or Firestore write."
                    />
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}
