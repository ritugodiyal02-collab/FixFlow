import type {
  CreateVisitReportInput,
  JobStatus,
  VisitOutcome,
  VisitReportFieldErrors,
} from '@/src/types/domain';

export const MIN_PART_QUANTITY = 1;
export const MAX_PART_QUANTITY = 20;

const VALID_OUTCOMES: readonly VisitOutcome[] = [
  'COMPLETED',
  'INCOMPLETE',
  'FURTHER_DIAGNOSIS_REQUIRED',
];

export interface VisitValidationResult {
  isValid: boolean;
  errors: VisitReportFieldErrors;
}

/**
 * Pure domain validation for technician visit reports.
 * Used by both the service layer (authoritative check before state update)
 * and the reporting UI (immediate field-level feedback).
 */
export function validateVisitReportInput(input: CreateVisitReportInput): VisitValidationResult {
  const errors: VisitReportFieldErrors = {};

  if (!input.visitDateTimeIso.trim() || Number.isNaN(new Date(input.visitDateTimeIso).getTime())) {
    errors.visitDateTimeIso = 'Enter a valid visit date and time.';
  }

  // The visit window is editable, but it must be a valid ordered range.
  const parseOptional = (value?: string): number | null => {
    if (!value || !value.trim()) return null;
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? NaN : parsed;
  };
  const start = parseOptional(input.visitStartIso);
  const end = parseOptional(input.visitEndIso);
  if (start !== null && Number.isNaN(start)) {
    errors.visitStartIso = 'Enter a valid visit start time.';
  }
  if (end !== null && Number.isNaN(end)) {
    errors.visitEndIso = 'Enter a valid visit end time.';
  }
  if (
    typeof start === 'number' && !Number.isNaN(start) &&
    typeof end === 'number' && !Number.isNaN(end) &&
    start > end
  ) {
    errors.visitEndIso = 'Visit end time must be after the start time.';
  }

  for (const key of ['partsUsed', 'pendingActions'] as const) {
    const values = input[key];
    if (values && (values.length > 20 || values.some((item) => !item.trim()))) {
      errors[key] = `Provide at most 20 non-empty entries.`;
    }
  }

  if (input.workPerformed.trim().length < 5) {
    errors.workPerformed = 'Describe the work performed (at least 5 characters).';
  }

  if (input.observations.trim().length < 5) {
    errors.observations =
      input.outcome === 'INCOMPLETE'
        ? 'Provide technician observations explaining the incomplete repair (at least 5 characters).'
        : 'Record technician observations (at least 5 characters).';
  }

  if (input.diagnosis.trim().length < 5) {
    errors.diagnosis = 'Enter the diagnosis or suspected issue (at least 5 characters).';
  }

  if (!VALID_OUTCOMES.includes(input.outcome)) {
    errors.outcome = 'Select a valid repair outcome.';
  }

  const trimmedPartName = input.requiredPartName?.trim() ?? '';
  const hasPartSpecified = trimmedPartName.length > 0;
  const qty = input.requiredQuantity;

  if (input.outcome === 'INCOMPLETE') {
    if (!input.incompleteReason || input.incompleteReason.trim().length < 5) {
      errors.incompleteReason = 'Specify the reason the repair could not be completed.';
    }

    if (!hasPartSpecified) {
      errors.requiredPartName = 'Select or enter the required spare part.';
    }

    if (
      qty === undefined ||
      qty === null ||
      typeof qty !== 'number' ||
      !Number.isFinite(qty) ||
      !Number.isInteger(qty) ||
      qty < MIN_PART_QUANTITY ||
      qty > MAX_PART_QUANTITY
    ) {
      errors.requiredQuantity = `Enter a whole-number quantity between ${MIN_PART_QUANTITY} and ${MAX_PART_QUANTITY}.`;
    }
  } else if (hasPartSpecified || (qty !== undefined && qty !== null)) {
    if (!hasPartSpecified) {
      errors.requiredPartName = 'Specify the spare part name when entering a quantity.';
    }
    if (
      qty === undefined ||
      qty === null ||
      typeof qty !== 'number' ||
      !Number.isFinite(qty) ||
      !Number.isInteger(qty) ||
      qty < MIN_PART_QUANTITY ||
      qty > MAX_PART_QUANTITY
    ) {
      errors.requiredQuantity = `Enter a whole-number quantity between ${MIN_PART_QUANTITY} and ${MAX_PART_QUANTITY}.`;
    }
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

/**
 * Deterministic mapping from visit outcome to the resulting job workflow status.
 * Mirrors the backend state-transition rule that FastAPI will enforce in Phase 2.
 */
export function deriveJobStatusFromVisitOutcome(outcome: VisitOutcome): JobStatus {
  switch (outcome) {
    case 'COMPLETED':
      return 'COMPLETED';
    case 'INCOMPLETE':
      return 'INCOMPLETE_PART_REQUIRED';
    case 'FURTHER_DIAGNOSIS_REQUIRED':
      return 'IN_PROGRESS';
  }
}
