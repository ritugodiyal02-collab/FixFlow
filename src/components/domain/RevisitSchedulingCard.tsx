import { CalendarCheck2, CalendarClock } from 'lucide-react';
import { useEffect, useState } from 'react';
import { appConfig } from '@/src/config/env';
import { Button } from '@/src/components/ui/Button';
import { FeedbackBanner } from '@/src/components/ui/StateBlocks';
import { StatusText } from '@/src/components/ui/StatusText';
import { useAsyncResource } from '@/src/hooks/useAsyncResource';
import { dataServices } from '@/src/services';
import type { ScheduleRevisitResult, ServiceJobDetail } from '@/src/types/domain';
import { formatDateTime, formatRevisitStatus } from '@/src/utils/format';

interface RevisitSchedulingCardProps {
  detail: ServiceJobDetail;
  technicianId: string;
  technicianName: string;
  onScheduled: (result: ScheduleRevisitResult) => void;
  embedded?: boolean;
}

export function RevisitSchedulingCard({
  detail,
  technicianId,
  technicianName,
  onScheduled,
  embedded = false,
}: RevisitSchedulingCardProps) {
  const [selectedSlotId, setSelectedSlotId] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const prSignature = detail.purchaseRequests.map((pr) => `${pr.id}:${pr.status}`).join(',');
  const checkSignature = detail.latestInventoryCheck
    ? `${detail.latestInventoryCheck.partId}:${detail.latestInventoryCheck.shortageQuantity}`
    : 'none';

  const availabilityState = useAsyncResource(
    (signal) =>
      detail.revisit
        ? Promise.resolve(null)
        : dataServices.revisits.getAvailableSlots(detail.job.id, { signal }),
    [detail.job.id, detail.job.status, detail.revisit?.id, prSignature, checkSignature],
  );

  // Pre-select the first available synthetic slot when slots load
  useEffect(() => {
    const slots = availabilityState.data?.slots;
    if (!slots) {
      return;
    }
    setSelectedSlotId((current) => {
      if (current && slots.some((slot) => slot.id === current && slot.available)) {
        return current;
      }
      return slots.find((slot) => slot.available)?.id ?? '';
    });
  }, [availabilityState.data]);

  async function handleConfirmRevisit() {
    if (!selectedSlotId) {
      setSubmitError('Select an available synthetic revisit slot first.');
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const result = await dataServices.revisits.scheduleRevisit(detail.job.id, {
        slotId: selectedSlotId,
        technicianId,
        technicianName,
        notes: notes.trim() || undefined,
      });
      setNotes('');
      onScheduled(result);
    } catch (error) {
      setSubmitError(
        error instanceof Error ? error.message : 'Unable to schedule revisit right now.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      aria-label="Revisit scheduling"
      className={
        embedded
          ? 'space-y-3.5'
          : 'rounded-xl border border-slate-200 bg-white p-5 space-y-4'
      }
    >
      {!embedded && (
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-slate-600 shrink-0" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-900">Revisit scheduling</h2>
          </div>
          {detail.revisit && (
            <StatusText label={formatRevisitStatus(detail.revisit.status)} tone="success" />
          )}
        </div>
      )}

      {detail.revisit ? (
        <div className="space-y-3 text-sm">
          <dl className="space-y-2 rounded-lg border border-slate-100 bg-slate-50/70 p-3.5 text-xs">
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-slate-500">Revisit ID</dt>
              <dd className="font-mono font-medium text-slate-900">{detail.revisit.id}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-slate-500">Date</dt>
              <dd className="font-medium text-slate-900 tabular-nums">
                {detail.revisit.dateLabel}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-slate-500">Time window</dt>
              <dd className="font-mono font-medium text-slate-900 tabular-nums">
                {detail.revisit.timeWindow}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-slate-500">Technician</dt>
              <dd className="font-medium text-slate-900">{detail.revisit.technicianName}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-slate-500">Scheduled at</dt>
              <dd className="font-mono text-slate-700 tabular-nums">
                {formatDateTime(detail.revisit.scheduledAtIso)}
              </dd>
            </div>
            {detail.revisit.linkedPurchaseRequestId && (
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-slate-500">Approved request</dt>
                <dd className="font-mono text-slate-800">
                  {detail.revisit.linkedPurchaseRequestId}
                </dd>
              </div>
            )}
          </dl>

          {detail.revisit.notes && (
            <p className="text-xs text-slate-600 leading-relaxed">{detail.revisit.notes}</p>
          )}

          <p className="text-xs text-slate-500 leading-relaxed">
            Customer status:{' '}
            <span className="font-medium text-slate-700">
              Synthetic confirmation (demo only)
            </span>{' '}
            — no real SMS, WhatsApp, email, or calendar invite was sent.
          </p>
        </div>
      ) : availabilityState.status === 'loading' ? (
        <p className="text-xs text-slate-500">Checking revisit eligibility and synthetic slots...</p>
      ) : availabilityState.status === 'error' ? (
        <FeedbackBanner
          tone="error"
          title="Could not check revisit availability"
          description={availabilityState.error ?? 'Retry refreshing the job details.'}
        />
      ) : availabilityState.data ? (
        <div className="space-y-3.5">
          {!availabilityState.data.eligibility.eligible ? (
            <div className="space-y-2">
              <FeedbackBanner
                tone={
                  availabilityState.data.eligibility.code === 'REJECTED_PURCHASE_BLOCKED'
                    ? 'error'
                    : availabilityState.data.eligibility.code === 'PENDING_APPROVAL_BLOCKED'
                      ? 'warning'
                      : 'info'
                }
                title={
                  availabilityState.data.eligibility.code === 'PENDING_APPROVAL_BLOCKED'
                    ? 'Awaiting manager approval'
                    : availabilityState.data.eligibility.code === 'REJECTED_PURCHASE_BLOCKED'
                      ? 'Blocked by rejected purchase request'
                      : 'Revisit scheduling unavailable'
                }
                description={availabilityState.data.eligibility.reason}
              />
            </div>
          ) : (
            <>
              <p className="text-xs text-slate-600 leading-relaxed">
                {availabilityState.data.eligibility.reason}
              </p>

              {submitError && (
                <FeedbackBanner
                  tone="error"
                  title="Could not confirm revisit"
                  description={submitError}
                />
              )}

              <fieldset className="space-y-2">
                <legend className="text-xs font-medium text-slate-700">
                  Synthetic available slots ({detail.job.assignedTechnician.name})
                </legend>
                <div className="space-y-2 pt-1">
                  {availabilityState.data.slots.map((slot) => {
                    const isSelected = selectedSlotId === slot.id;
                    return (
                      <label
                        key={slot.id}
                        className={`flex min-h-[48px] items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs transition-colors ${
                          !slot.available
                            ? 'cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400'
                            : isSelected
                              ? 'cursor-pointer border-blue-700 bg-blue-50/40 text-slate-900'
                              : 'cursor-pointer border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="radio"
                          name={`revisit-slot-${detail.job.id}`}
                          value={slot.id}
                          disabled={!slot.available || submitting}
                          checked={isSelected}
                          onChange={() => {
                            setSelectedSlotId(slot.id);
                            setSubmitError(null);
                          }}
                          className="mt-0.5 h-4 w-4 accent-blue-700 shrink-0"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-2">
                            <span className="font-medium">{slot.dateLabel}</span>
                            <span className="font-mono tabular-nums">{slot.timeWindow}</span>
                          </span>
                          {!slot.available && (
                            <span className="mt-0.5 block text-[11px] text-slate-500">
                              Unavailable · {slot.unavailableReason ?? 'Occupied'}
                            </span>
                          )}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              <div>
                <label
                  htmlFor="revisit-notes"
                  className="block text-xs font-medium text-slate-700"
                >
                  Revisit note <span className="font-normal text-slate-500">(optional)</span>
                </label>
                <input
                  id="revisit-notes"
                  type="text"
                  value={notes}
                  disabled={submitting}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="e.g. Collect approved compressor from depot before arrival"
                  className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none disabled:bg-slate-50"
                />
              </div>

              <Button
                variant="primary"
                size="md"
                disabled={submitting || !selectedSlotId}
                onClick={handleConfirmRevisit}
                className="w-full"
              >
                <CalendarCheck2 className="h-4 w-4" aria-hidden="true" />
                <span>{submitting ? 'Confirming revisit...' : 'Confirm Revisit Slot'}</span>
              </Button>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                {appConfig.dataSourceMode === 'backend' 
                  ? 'Synthetic availability & demo confirmation only. Revisit is persisted to the backend; no real SMS, WhatsApp, or email is sent.'
                  : 'Synthetic availability & demo confirmation only. Updates shared in-memory mock state and audit trail; no real calendar sync, SMS, WhatsApp, or email is sent.'}
              </p>
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}
