import type { VisitPreview } from '@/src/hooks/useGeminiLiveSession';

export const EDITABLE_PREVIEW_FIELDS = [
  'visitDateTimeIso',
  'visitStartIso',
  'visitEndIso',
  'customerComplaint',
  'workPerformed',
  'observations',
  'diagnosis',
  'outcome',
  'incompleteReason',
  'requiredPartSku',
  'requiredPartName',
  'requiredQuantity',
  'additionalNotes',
] as const;

export type PreviewFields = Record<string, string | number | string[] | null>;

export interface PreviewEditResult {
  ok: boolean;
  preview: VisitPreview;
  error?: string;
}

const VALID_OUTCOMES = new Set([
  'COMPLETED',
  'INCOMPLETE',
  'FURTHER_DIAGNOSIS_REQUIRED',
]);

/**
 * Return an updated preview without mutating the current one. This is the
 * single edit path used by both voice corrections and manual field edits, so
 * the same draft is updated in place. It never saves or changes the system
 * submission timestamp.
 */
export function applyPreviewFieldEdits(
  preview: VisitPreview,
  fields: PreviewFields,
): PreviewEditResult {
  const updated: VisitPreview = { ...preview };
  for (const [rawKey, rawValue] of Object.entries(fields)) {
    const key = rawKey as keyof VisitPreview;
    if (!EDITABLE_PREVIEW_FIELDS.includes(rawKey as (typeof EDITABLE_PREVIEW_FIELDS)[number])) {
      return { ok: false, preview, error: `Unsupported report field: ${rawKey}` };
    }
    if (rawValue === null) {
      (updated[key] as string | number | string[] | null | undefined) = null;
      continue;
    }
    if (key === 'requiredQuantity') {
      const quantity = Number(rawValue);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
        return {
          ok: false,
          preview,
          error: 'Quantity must be a whole number between 1 and 20.',
        };
      }
      updated.requiredQuantity = quantity;
      continue;
    }
    if (key === 'outcome') {
      const outcome = String(rawValue).toUpperCase();
      if (!VALID_OUTCOMES.has(outcome)) {
        return { ok: false, preview, error: 'Select a valid visit outcome.' };
      }
      updated.outcome = outcome;
      continue;
    }
    (updated[key] as string | string[] | undefined) = Array.isArray(rawValue)
      ? [...rawValue]
      : String(rawValue);
  }
  return { ok: true, preview: updated };
}
