import { ArrowLeft, CheckCircle2, ClipboardList } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { appConfig } from '@/src/config/env';
import { Button } from '@/src/components/ui/Button';
import { Drawer } from '@/src/components/ui/Drawer';
import { FeedbackBanner } from '@/src/components/ui/StateBlocks';
import { JobStatusText } from '@/src/components/ui/StatusText';
import { dataServices, ApiError } from '@/src/services';
import {
  MAX_PART_QUANTITY,
  MIN_PART_QUANTITY,
  deriveJobStatusFromVisitOutcome,
  validateVisitReportInput,
} from '@/src/services/visitValidation';
import type {
  CreateVisitReportInput,
  ServiceJob,
  SparePartCatalogItem,
  SubmitVisitReportResult,
  VisitOutcome,
  VisitReportFieldErrors,
} from '@/src/types/domain';
import { formatDateTime, formatVisitOutcome } from '@/src/utils/format';

interface VisitReportDrawerProps {
  open: boolean;
  job: ServiceJob;
  technicianId: string;
  technicianName: string;
  onClose: () => void;
  onSubmitted: (result: SubmitVisitReportResult) => void;
}

interface VisitFormValues {
  visitDateTimeLocal: string;
  workPerformed: string;
  observations: string;
  diagnosis: string;
  outcome: VisitOutcome;
  incompleteReason: string;
  selectedPartSku: string;
  customPartName: string;
  quantityText: string;
  additionalNotes: string;
}

const CUSTOM_PART_VALUE = '__CUSTOM__';

const OUTCOME_OPTIONS: readonly {
  value: VisitOutcome;
  label: string;
  hint: string;
}[] = [
  {
    value: 'COMPLETED',
    label: 'Repair completed',
    hint: 'Appliance tested and working normally.',
  },
  {
    value: 'INCOMPLETE',
    label: 'Repair incomplete',
    hint: 'Requires a spare part or follow-up visit.',
  },
  {
    value: 'FURTHER_DIAGNOSIS_REQUIRED',
    label: 'Further diagnosis required',
    hint: 'Additional inspection or escalation needed.',
  },
];

function getDefaultLocalDateTime(): string {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60_000;
  const local = new Date(now.getTime() - offsetMs);
  return local.toISOString().slice(0, 16);
}

function createInitialFormState(): VisitFormValues {
  return {
    visitDateTimeLocal: getDefaultLocalDateTime(),
    workPerformed: '',
    observations: '',
    diagnosis: '',
    outcome: 'INCOMPLETE',
    incompleteReason: '',
    selectedPartSku: '',
    customPartName: '',
    quantityText: '1',
    additionalNotes: '',
  };
}

export function VisitReportDrawer({
  open,
  job,
  technicianId,
  technicianName,
  onClose,
  onSubmitted,
}: VisitReportDrawerProps) {
  const [step, setStep] = useState<'edit' | 'review'>('edit');
  const [values, setValues] = useState<VisitFormValues>(createInitialFormState);
  const [fieldErrors, setFieldErrors] = useState<VisitReportFieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [spareParts, setSpareParts] = useState<SparePartCatalogItem[]>([]);
  const [partsLoading, setPartsLoading] = useState(false);

  useEffect(() => {
    if (!open) {
      return;
    }

    setStep('edit');
    setValues(createInitialFormState());
    setFieldErrors({});
    setSubmitError(null);
    setIsSubmitting(false);

    const controller = new AbortController();
    setPartsLoading(true);
    dataServices.jobs
      .listSpareParts(job.appliance.category, { signal: controller.signal })
      .then((parts) => {
        if (!controller.signal.aborted) {
          setSpareParts(parts);
          setPartsLoading(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setSpareParts([]);
          setPartsLoading(false);
        }
      });

    return () => controller.abort();
  }, [open, job.id, job.appliance.category]);

  function updateField<K extends keyof VisitFormValues>(key: K, value: VisitFormValues[K]) {
    setValues((prev) => ({ ...prev, [key]: value }));
    setSubmitError(null);
    setFieldErrors((prev) => {
      if (Object.keys(prev).length === 0) {
        return prev;
      }
      const next = { ...prev };
      if (key === 'visitDateTimeLocal') delete next.visitDateTimeIso;
      if (key === 'workPerformed') delete next.workPerformed;
      if (key === 'observations') delete next.observations;
      if (key === 'diagnosis') delete next.diagnosis;
      if (key === 'outcome') {
        delete next.outcome;
        delete next.incompleteReason;
        delete next.requiredPartName;
        delete next.requiredQuantity;
      }
      if (key === 'incompleteReason') delete next.incompleteReason;
      if (key === 'selectedPartSku' || key === 'customPartName') delete next.requiredPartName;
      if (key === 'quantityText') delete next.requiredQuantity;
      return next;
    });
  }

  function buildPayload(): CreateVisitReportInput {
    const selectedCatalogPart = spareParts.find((part) => part.sku === values.selectedPartSku);
    const isCustomPart = values.selectedPartSku === CUSTOM_PART_VALUE;

    const requiredPartName = isCustomPart
      ? values.customPartName.trim()
      : selectedCatalogPart
        ? selectedCatalogPart.name
        : '';

    const requiredPartSku = selectedCatalogPart ? selectedCatalogPart.sku : undefined;

    const rawQty = values.quantityText.trim();
    const shouldIncludeQty =
      values.outcome === 'INCOMPLETE' || requiredPartName.length > 0 || rawQty.length > 0;
    const parsedQuantity = shouldIncludeQty
      ? rawQty === ''
        ? null
        : Number(rawQty)
      : undefined;

    return {
      technicianId,
      technicianName,
      visitDateTimeIso: values.visitDateTimeLocal,
      workPerformed: values.workPerformed,
      observations: values.observations,
      diagnosis: values.diagnosis,
      outcome: values.outcome,
      incompleteReason:
        values.outcome === 'INCOMPLETE' ? values.incompleteReason : undefined,
      requiredPartSku,
      requiredPartName: requiredPartName || undefined,
      requiredQuantity: parsedQuantity,
      additionalNotes: values.additionalNotes.trim() || undefined,
    };
  }

  function handleReviewSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const payload = buildPayload();
    const validation = validateVisitReportInput(payload);

    if (!validation.isValid) {
      setFieldErrors(validation.errors);
      return;
    }

    setFieldErrors({});
    setSubmitError(null);
    setStep('review');
  }

  async function handleConfirmSubmission() {
    const payload = buildPayload();
    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const result = await dataServices.jobs.submitVisitReport(job.id, payload);
      onSubmitted(result);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'VALIDATION_ERROR' && error.details) {
        setFieldErrors(error.details as VisitReportFieldErrors);
        setStep('edit');
        setSubmitError(error.message);
      } else {
        setSubmitError(
          error instanceof Error
            ? error.message
            : 'Unable to submit the visit report right now.',
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  const previewPayload = buildPayload();
  const nextJobStatus = deriveJobStatusFromVisitOutcome(values.outcome);

  return (
    <Drawer
      open={open}
      onClose={isSubmitting ? () => undefined : onClose}
      title={step === 'edit' ? 'Record visit report' : 'Review visit report'}
      subtitle={`${job.id} · ${job.appliance.brand} ${job.appliance.modelNumber}`}
    >
      {step === 'edit' ? (
        <form onSubmit={handleReviewSubmit} noValidate className="space-y-5 text-sm">
          {submitError && (
            <FeedbackBanner tone="error" title="Could not submit visit report" description={submitError} />
          )}

          {/* Visit date and time */}
          <div>
            <label
              htmlFor="visit-datetime"
              className="block text-xs font-medium text-slate-700"
            >
              Visit date and time <span className="text-red-600">*</span>
            </label>
            <input
              id="visit-datetime"
              type="datetime-local"
              value={values.visitDateTimeLocal}
              onChange={(event) => updateField('visitDateTimeLocal', event.target.value)}
              aria-invalid={Boolean(fieldErrors.visitDateTimeIso)}
              className="mt-1.5 min-h-[44px] sm:min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-mono text-slate-900 focus:border-blue-700 focus:outline-none"
            />
            {fieldErrors.visitDateTimeIso && (
              <p className="mt-1 text-xs text-red-700">{fieldErrors.visitDateTimeIso}</p>
            )}
          </div>

          {/* Repair outcome */}
          <fieldset>
            <legend className="block text-xs font-medium text-slate-700">
              Repair outcome <span className="text-red-600">*</span>
            </legend>
            <div className="mt-2 space-y-2">
              {OUTCOME_OPTIONS.map((option) => {
                const isSelected = values.outcome === option.value;
                return (
                  <label
                    key={option.value}
                    className={`flex min-h-[48px] cursor-pointer items-start gap-3 rounded-lg border px-3.5 py-2.5 transition-colors ${
                      isSelected
                        ? 'border-blue-700 bg-blue-50/40'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="repair-outcome"
                      value={option.value}
                      checked={isSelected}
                      onChange={() => {
                        updateField('outcome', option.value);
                        if (option.value !== 'INCOMPLETE' && !values.selectedPartSku) {
                          updateField('quantityText', '');
                        } else if (option.value === 'INCOMPLETE' && !values.quantityText) {
                          updateField('quantityText', '1');
                        }
                      }}
                      className="mt-1 h-4 w-4 accent-blue-700 shrink-0"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-slate-900">
                        {option.label}
                      </span>
                      <span className="block text-xs text-slate-500">{option.hint}</span>
                    </span>
                  </label>
                );
              })}
            </div>
            {fieldErrors.outcome && (
              <p className="mt-1 text-xs text-red-700">{fieldErrors.outcome}</p>
            )}
          </fieldset>

          {/* Work performed */}
          <div>
            <label htmlFor="visit-work" className="block text-xs font-medium text-slate-700">
              Work performed <span className="text-red-600">*</span>
            </label>
            <textarea
              id="visit-work"
              rows={3}
              value={values.workPerformed}
              onChange={(event) => updateField('workPerformed', event.target.value)}
              placeholder="e.g. Inspected refrigerant pressure, tested start relay and compressor winding continuity."
              aria-invalid={Boolean(fieldErrors.workPerformed)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none"
            />
            {fieldErrors.workPerformed && (
              <p className="mt-1 text-xs text-red-700">{fieldErrors.workPerformed}</p>
            )}
          </div>

          {/* Technician observations */}
          <div>
            <label
              htmlFor="visit-observations"
              className="block text-xs font-medium text-slate-700"
            >
              {values.outcome === 'INCOMPLETE'
                ? 'Technician observations & additional findings'
                : 'Technician observations'}{' '}
              <span className="text-red-600">*</span>
            </label>
            <textarea
              id="visit-observations"
              rows={2}
              value={values.observations}
              onChange={(event) => updateField('observations', event.target.value)}
              placeholder="e.g. Compressor trips thermal protector within 2 minutes; high locked-rotor amps measured."
              aria-invalid={Boolean(fieldErrors.observations)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none"
            />
            {fieldErrors.observations && (
              <p className="mt-1 text-xs text-red-700">{fieldErrors.observations}</p>
            )}
          </div>

          {/* Diagnosis / suspected issue */}
          <div>
            <label
              htmlFor="visit-diagnosis"
              className="block text-xs font-medium text-slate-700"
            >
              Diagnosis / suspected issue <span className="text-red-600">*</span>
            </label>
            <textarea
              id="visit-diagnosis"
              rows={2}
              value={values.diagnosis}
              onChange={(event) => updateField('diagnosis', event.target.value)}
              placeholder="e.g. Internal compressor winding short; full OEM compressor replacement needed."
              aria-invalid={Boolean(fieldErrors.diagnosis)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none"
            />
            {fieldErrors.diagnosis && (
              <p className="mt-1 text-xs text-red-700">{fieldErrors.diagnosis}</p>
            )}
          </div>

          {/* Incomplete repair reason (required when incomplete) */}
          {values.outcome === 'INCOMPLETE' && (
            <div>
              <label
                htmlFor="visit-incomplete-reason"
                className="block text-xs font-medium text-slate-700"
              >
                Reason for incomplete repair <span className="text-red-600">*</span>
              </label>
              <textarea
                id="visit-incomplete-reason"
                rows={2}
                value={values.incompleteReason}
                onChange={(event) => updateField('incompleteReason', event.target.value)}
                placeholder="e.g. Compatible compressor unavailable in technician van kit; spare part required."
                aria-invalid={Boolean(fieldErrors.incompleteReason)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none"
              />
              {fieldErrors.incompleteReason && (
                <p className="mt-1 text-xs text-red-700">{fieldErrors.incompleteReason}</p>
              )}
            </div>
          )}

          {/* Parts required & quantity */}
          <div className="space-y-3 border-t border-slate-200 pt-4">
            <div>
              <h3 className="text-xs font-semibold text-slate-900">
                Spare parts required{' '}
                {values.outcome === 'INCOMPLETE' ? (
                  <span className="text-red-600">*</span>
                ) : (
                  <span className="font-normal text-slate-500">(optional)</span>
                )}
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Submitting an incomplete repair automatically checks warehouse stock (without
                deducting inventory) and raises a manager-gated purchase request if stock is short.
              </p>
            </div>

            <div>
              <label htmlFor="visit-part-select" className="block text-xs font-medium text-slate-700">
                Spare part
              </label>
              <select
                id="visit-part-select"
                value={values.selectedPartSku}
                disabled={partsLoading}
                onChange={(event) => {
                  const nextSku = event.target.value;
                  updateField('selectedPartSku', nextSku);
                  if (nextSku && !values.quantityText) {
                    updateField('quantityText', '1');
                  }
                  if (!nextSku && values.outcome !== 'INCOMPLETE') {
                    updateField('quantityText', '');
                  }
                }}
                aria-invalid={Boolean(fieldErrors.requiredPartName)}
                className="mt-1.5 min-h-[44px] sm:min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-700 focus:outline-none disabled:bg-slate-50"
              >
                <option value="">
                  {partsLoading
                    ? 'Loading spare part catalog...'
                    : values.outcome === 'INCOMPLETE'
                      ? 'Select required spare part'
                      : 'None required'}
                </option>
                {spareParts.map((part) => (
                  <option key={part.sku} value={part.sku}>
                    {part.name} ({part.sku})
                  </option>
                ))}
                <option value={CUSTOM_PART_VALUE}>Other spare part (specify manually)</option>
              </select>

              {values.selectedPartSku === CUSTOM_PART_VALUE && (
                <input
                  type="text"
                  value={values.customPartName}
                  onChange={(event) => updateField('customPartName', event.target.value)}
                  placeholder="Enter spare part description or model"
                  aria-label="Custom spare part description"
                  className="mt-2 min-h-[44px] sm:min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none"
                />
              )}
              {fieldErrors.requiredPartName && (
                <p className="mt-1 text-xs text-red-700">{fieldErrors.requiredPartName}</p>
              )}
            </div>

            <div>
              <label htmlFor="visit-quantity" className="block text-xs font-medium text-slate-700">
                Quantity required{' '}
                {values.outcome === 'INCOMPLETE' && <span className="text-red-600">*</span>}
              </label>
              <input
                id="visit-quantity"
                type="number"
                min={MIN_PART_QUANTITY}
                max={MAX_PART_QUANTITY}
                step={1}
                inputMode="numeric"
                value={values.quantityText}
                onChange={(event) => updateField('quantityText', event.target.value)}
                placeholder="1"
                aria-invalid={Boolean(fieldErrors.requiredQuantity)}
                className="mt-1.5 min-h-[44px] sm:min-h-[38px] w-32 rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm tabular-nums text-slate-900 focus:border-blue-700 focus:outline-none"
              />
              {fieldErrors.requiredQuantity && (
                <p className="mt-1 text-xs text-red-700">{fieldErrors.requiredQuantity}</p>
              )}
            </div>
          </div>

          {/* Additional notes */}
          <div>
            <label htmlFor="visit-notes" className="block text-xs font-medium text-slate-700">
              Additional notes <span className="font-normal text-slate-500">(optional)</span>
            </label>
            <textarea
              id="visit-notes"
              rows={2}
              value={values.additionalNotes}
              onChange={(event) => updateField('additionalNotes', event.target.value)}
              placeholder="Customer handover remarks, access instructions, or safety precautions."
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none"
            />
          </div>

          <div className="flex flex-col-reverse gap-2.5 border-t border-slate-200 pt-4 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              <ClipboardList className="h-4 w-4" aria-hidden="true" />
              <span>Review visit report</span>
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-5 text-sm">
          {submitError && (
            <FeedbackBanner tone="error" title="Submission failed" description={submitError} />
          )}

          <p className="text-xs text-slate-600 leading-relaxed">
            Verify all captured visit details before confirming. You can go back to edit any field.
          </p>

          <dl className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50/50 px-4">
            <div className="py-3 flex items-baseline justify-between gap-4">
              <dt className="text-xs text-slate-500">Visit date & time</dt>
              <dd className="font-mono text-xs font-medium text-slate-900 tabular-nums">
                {formatDateTime(previewPayload.visitDateTimeIso)}
              </dd>
            </div>

            <div className="py-3 flex items-baseline justify-between gap-4">
              <dt className="text-xs text-slate-500">Repair outcome</dt>
              <dd className="font-medium text-slate-900">
                {formatVisitOutcome(previewPayload.outcome)}
              </dd>
            </div>

            <div className="py-3 flex items-baseline justify-between gap-4">
              <dt className="text-xs text-slate-500">Resulting job status</dt>
              <dd className="text-right">
                {values.outcome === 'INCOMPLETE' ? (
                  <span className="text-xs font-medium text-amber-700">
                    Determined by inventory check (Awaiting approval if short)
                  </span>
                ) : (
                  <JobStatusText status={nextJobStatus} />
                )}
              </dd>
            </div>

            <div className="py-3 space-y-1">
              <dt className="text-xs text-slate-500">Work performed</dt>
              <dd className="text-slate-900 leading-relaxed">{previewPayload.workPerformed}</dd>
            </div>

            <div className="py-3 space-y-1">
              <dt className="text-xs text-slate-500">Technician observations</dt>
              <dd className="text-slate-900 leading-relaxed">{previewPayload.observations}</dd>
            </div>

            <div className="py-3 space-y-1">
              <dt className="text-xs text-slate-500">Diagnosis / suspected issue</dt>
              <dd className="text-slate-900 leading-relaxed">{previewPayload.diagnosis}</dd>
            </div>

            {previewPayload.incompleteReason && (
              <div className="py-3 space-y-1">
                <dt className="text-xs text-slate-500">Reason for incomplete repair</dt>
                <dd className="text-slate-900 leading-relaxed">
                  {previewPayload.incompleteReason}
                </dd>
              </div>
            )}

            {previewPayload.requiredPartName && (
              <div className="py-3 space-y-1">
                <dt className="text-xs text-slate-500">Required spare part & quantity</dt>
                <dd className="text-slate-900">
                  {previewPayload.requiredPartName}
                  {previewPayload.requiredPartSku && (
                    <span className="ml-1.5 font-mono text-xs text-slate-500">
                      ({previewPayload.requiredPartSku})
                    </span>
                  )}
                  <span className="ml-2 font-mono text-xs font-medium text-slate-900 tabular-nums">
                    Qty {previewPayload.requiredQuantity}
                  </span>
                </dd>
              </div>
            )}

            {previewPayload.additionalNotes && (
              <div className="py-3 space-y-1">
                <dt className="text-xs text-slate-500">Additional notes</dt>
                <dd className="text-slate-700 leading-relaxed">{previewPayload.additionalNotes}</dd>
              </div>
            )}
          </dl>

          {appConfig.dataSourceMode !== 'backend' && (
            <FeedbackBanner
              tone="info"
              title="Mock service submission only"
              description="Confirming updates the shared in-memory mock dataset for technician and manager views. It does not persist to Firestore or the Python FastAPI backend yet."
            />
          )}

          <div className="flex flex-col-reverse gap-2.5 border-t border-slate-200 pt-4 sm:flex-row sm:justify-between">
            <Button
              variant="secondary"
              onClick={() => setStep('edit')}
              disabled={isSubmitting}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Edit report</span>
            </Button>
            <Button
              variant="primary"
              onClick={handleConfirmSubmission}
              disabled={isSubmitting}
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>{isSubmitting ? 'Submitting...' : 'Confirm & submit report'}</span>
            </Button>
          </div>
        </div>
      )}
    </Drawer>
  );
}
