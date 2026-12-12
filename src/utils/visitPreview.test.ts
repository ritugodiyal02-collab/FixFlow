import assert from 'node:assert/strict';
import test from 'node:test';

import type { VisitPreview } from '@/src/hooks/useGeminiLiveSession';
import { validateVisitReportInput } from '@/src/services/visitValidation';
import { applyPreviewFieldEdits } from '@/src/utils/visitPreview';

const basePreview: VisitPreview = {
  visitDateTimeIso: '2026-12-06T10:00:00Z',
  workPerformed: 'Inspected the outdoor unit.',
  observations: 'Compressor does not start.',
  diagnosis: 'Suspected compressor fault.',
  outcome: 'INCOMPLETE',
  incompleteReason: 'Compatible compressor not in stock.',
  requiredPartSku: 'CMP-1',
  requiredPartName: 'Compressor',
  requiredQuantity: 1,
  submittedAtIso: '2026-12-06T10:05:00Z',
};

test('preview edits return a new object and preserve the submission timestamp', () => {
  const result = applyPreviewFieldEdits(basePreview, {
    diagnosis: 'Compressor winding short confirmed.',
  });

  assert.equal(result.ok, true);
  assert.notEqual(result.preview, basePreview);
  assert.equal(basePreview.diagnosis, 'Suspected compressor fault.');
  assert.equal(result.preview.diagnosis, 'Compressor winding short confirmed.');
  assert.equal(result.preview.submittedAtIso, basePreview.submittedAtIso);
});

test('editable visit timestamps are applied and validated', () => {
  const result = applyPreviewFieldEdits(basePreview, {
    visitStartIso: '2026-12-06T10:00:00Z',
    visitEndIso: '2026-12-06T10:45:00Z',
  });
  assert.equal(result.ok, true);

  const report = {
    technicianId: 'tech-01',
    technicianName: 'Rohan Verma',
    workPerformed: result.preview.workPerformed,
    observations: result.preview.observations,
    diagnosis: result.preview.diagnosis,
    outcome: 'INCOMPLETE' as const,
    incompleteReason: result.preview.incompleteReason ?? undefined,
    requiredPartName: result.preview.requiredPartName ?? undefined,
    requiredQuantity: result.preview.requiredQuantity ?? undefined,
    visitDateTimeIso: result.preview.visitDateTimeIso,
    visitStartIso: result.preview.visitStartIso ?? undefined,
    visitEndIso: result.preview.visitEndIso ?? undefined,
  };
  assert.equal(validateVisitReportInput(report).isValid, true);

  const reversed = applyPreviewFieldEdits(result.preview, {
    visitStartIso: '2026-12-06T11:00:00Z',
    visitEndIso: '2026-12-06T10:45:00Z',
  });
  assert.equal(reversed.ok, true);
  const invalidReport = {
    ...report,
    visitStartIso: reversed.preview.visitStartIso ?? undefined,
    visitEndIso: reversed.preview.visitEndIso ?? undefined,
  };
  assert.equal(validateVisitReportInput(invalidReport).errors.visitEndIso, 'Visit end time must be after the start time.');
});

test('invalid quantity and outcome edits are rejected without changing the draft', () => {
  const quantity = applyPreviewFieldEdits(basePreview, { requiredQuantity: 21 });
  assert.equal(quantity.ok, false);
  assert.equal(quantity.preview.requiredQuantity, 1);

  const outcome = applyPreviewFieldEdits(basePreview, { outcome: 'MAYBE' });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.preview.outcome, 'INCOMPLETE');

  const unknown = applyPreviewFieldEdits(basePreview, { submittedAtIso: '2020-01-01T00:00:00Z' });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.preview.submittedAtIso, basePreview.submittedAtIso);
});
