import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { appConfig } from '@/src/config/env';
import { ApiError } from '@/src/services/apiClient';
import { backendServices } from '@/src/services/backendService';
import { dataServices } from '@/src/services/index';
import { mockServices } from '@/src/services/mock/mockService';
import type { CreateVisitReportInput } from '@/src/types/domain';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test('service registry defaults to the mock implementation', () => {
  assert.equal(appConfig.dataSourceMode, 'mock');
  assert.equal(dataServices, mockServices);
});

test('backend revisit service loads slots and maps a scheduled revisit', async () => {
  const backendRevisit = {
    id: 'RV-1',
    jobId: 'JOB-1',
    slotId: 'SLOT-1',
    dateLabel: 'Mon, 7 Dec',
    timeWindow: '10:00 AM – 12:00 PM',
    proposedWindow: 'Mon, 7 Dec · 10:00 AM – 12:00 PM',
    technicianId: 'TECH-1',
    technicianName: 'Technician One',
    status: 'CONFIRMED',
    technicianConfirmed: true,
    customerConfirmed: true,
    customerConfirmationStatus: 'SYNTHETIC_CONFIRMED',
    linkedPurchaseRequestId: null,
    scheduledAtIso: '2026-12-06T10:00:00Z',
    updatedAtIso: '2026-12-06T10:00:00Z',
    notes: null,
  };

  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes('revisit-slots')) {
      return jsonResponse({
        eligibility: {
          eligible: true,
          code: 'ELIGIBLE_PART_APPROVED',
          reason: 'Approved',
        },
        slots: [
          {
            id: 'SLOT-1',
            dateLabel: 'Mon, 7 Dec',
            timeWindow: '10:00 AM – 12:00 PM',
            windowLabel: 'Mon, 7 Dec · 10:00 AM – 12:00 PM',
            startIso: '2026-12-07T10:00:00+05:30',
            endIso: '2026-12-07T12:00:00+05:30',
            available: true,
          },
        ],
      });
    }
    return jsonResponse({
      revisit: backendRevisit,
      jobDetail: backendJobDetail([], backendRevisit),
    });
  };

  const availability = await backendServices.revisits.getAvailableSlots('JOB-1');
  assert.equal(availability.eligibility.eligible, true);
  assert.equal(availability.slots[0].id, 'SLOT-1');

  const result = await backendServices.revisits.scheduleRevisit('JOB-1', {
    slotId: 'SLOT-1',
    technicianId: 'TECH-1',
    technicianName: 'Technician One',
  });
  assert.equal(result.revisit.id, 'RV-1');
  assert.equal(result.revisit.notes, undefined);
  assert.equal(result.revisit.linkedPurchaseRequestId, undefined);
  assert.equal(result.jobDetail.revisit?.id, 'RV-1');
});

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
  });
}

const backendJob = {
  id: 'JOB-1',
  title: 'Refrigerator repair',
  reportedIssue: 'Not cooling',
  status: 'ASSIGNED',
  priority: 'STANDARD',
  appliance: {
    category: 'REFRIGERATOR',
    brand: 'LG',
    modelNumber: 'GL-1',
    capacityLabel: '322L',
    warrantyStatus: 'IN_WARRANTY',
  },
  customer: {
    id: 'CUSTOMER-1',
    name: 'Customer One',
    phone: '9000000000',
    locality: 'Koramangala',
    city: 'Bengaluru',
    addressLine: '80 Feet Road',
    preferredWindow: 'Today afternoon',
  },
  assignedTechnician: {
    id: 'TECH-1',
    name: 'Technician One',
    zone: 'East',
    languages: ['English'],
  },
  scheduledSlot: 'Today afternoon',
  slaDeadlineIso: '2026-12-06T18:00:00+05:30',
  updatedAtIso: '2026-12-06T10:00:00+05:30',
  pendingPurchaseRequestId: null,
  hasOpenSlaAlert: false,
};

const backendVisitReport = {
  id: 'VISIT-1',
  jobId: 'JOB-1',
  technicianId: 'TECH-1',
  technicianName: 'Technician One',
  visitDateTimeIso: '2026-12-06T10:00:00Z',
  outcome: 'INCOMPLETE',
  workPerformed: 'Inspected unit',
  observations: 'Compressor will not start',
  diagnosis: 'Compressor failure',
  incompleteReason: null,
  requiredPartSku: null,
  requiredPartName: null,
  requiredQuantity: null,
  additionalNotes: null,
  recordedAtIso: '2026-12-06T10:01:00Z',
  sourceChannel: 'TECHNICIAN_UI',
};

function backendJobDetail(
  purchaseRequests: unknown[] = [],
  revisit: unknown = null,
) {
  return {
    job: backendJob,
    visitReports: [backendVisitReport],
    latestInventoryCheck: null,
    purchaseRequests,
    revisit,
    slaAlerts: [],
    auditTrail: [],
  };
}

const backendPurchaseRequest = {
  id: 'PR-1',
  jobId: 'JOB-1',
  visitReportId: 'VISIT-1',
  jobTitle: 'Refrigerator repair',
  applianceSummary: 'LG GL-1 (322L)',
  requestedByTechnicianId: 'TECH-1',
  requestedByTechnicianName: 'Technician One',
  partId: 'PART-1',
  partSku: 'PART-1',
  partName: 'Compressor',
  requiredQuantity: 2,
  availableQuantity: 0,
  shortageQuantity: 2,
  quantity: 2,
  compatibilityVerified: true,
  compatibleModels: ['GL-1'],
  quote: {
    supplierId: null,
    supplierName: 'Supplier One',
    supplierContact: null,
    unitPriceInr: 100,
    estimatedLeadTimeDays: 2,
    quoteReference: 'QT-PR-1',
  },
  totalAmountInr: 200,
  status: 'APPROVED',
  requestedAtIso: '2026-12-06T10:02:00Z',
  decidedByManagerId: 'MANAGER-1',
  decisionNote: null,
};

test('technician jobs map the query and nullable optional fields', async () => {
  let requestUrl = '';
  let requestSignal: AbortSignal | null | undefined;
  globalThis.fetch = async (input, init) => {
    requestUrl = String(input);
    requestSignal = init?.signal;
    return jsonResponse([backendJob]);
  };

  const controller = new AbortController();
  const jobs = await backendServices.jobs.listTechnicianJobs('TECH-1', {
    signal: controller.signal,
  });

  assert.equal(new URL(requestUrl).searchParams.get('technicianId'), 'TECH-1');
  assert.equal(requestSignal, controller.signal);
  assert.equal(jobs[0].pendingPurchaseRequestId, undefined);
});

test('visit reports map the frontend body and complete backend result', async () => {
  let requestBody: unknown;
  globalThis.fetch = async (_input, init) => {
    requestBody = JSON.parse(String(init?.body));
    return jsonResponse({
      visitReport: backendVisitReport,
      inventoryCheck: null,
      purchaseRequest: null,
      duplicatePurchaseRequestPrevented: false,
      jobDetail: backendJobDetail(),
    });
  };

  const input: CreateVisitReportInput = {
    technicianId: 'TECH-1',
    technicianName: 'Technician One',
    visitDateTimeIso: '2026-12-06T10:00:00Z',
    workPerformed: 'Inspected unit',
    observations: 'Compressor will not start',
    diagnosis: 'Compressor failure',
    outcome: 'INCOMPLETE',
    incompleteReason: 'Part unavailable',
    requiredPartSku: 'PART-1',
    requiredPartName: 'Compressor',
    requiredQuantity: 2,
    additionalNotes: 'Return after approval',
  };

  const result = await backendServices.jobs.submitVisitReport('JOB-1', input);

  assert.deepEqual(requestBody, input);
  assert.equal(result.visitReport.incompleteReason, undefined);
  assert.equal(result.jobDetail.job.pendingPurchaseRequestId, undefined);
  assert.equal(result.inventoryCheck, null);
  assert.equal(result.purchaseRequest, null);
  assert.equal(result.jobDetail.revisit, null);
  assert.deepEqual(result.jobDetail.slaAlerts, []);
});

test('manager decisions send the demo role and map to the frontend result', async () => {
  let requestHeaders: Headers | undefined;
  let requestBody: unknown;
  globalThis.fetch = async (_input, init) => {
    requestHeaders = new Headers(init?.headers);
    requestBody = JSON.parse(String(init?.body));
    return jsonResponse({
      purchaseRequest: backendPurchaseRequest,
      jobDetail: backendJobDetail([backendPurchaseRequest]),
    });
  };

  const result = await backendServices.approvals.decidePurchaseRequest('PR-1', {
    decision: 'APPROVE',
    actor: { id: 'MANAGER-1', name: 'Manager One', role: 'manager' },
    note: 'Approved',
  });

  assert.equal(requestHeaders?.get('X-Demo-Role'), 'manager');
  assert.deepEqual(requestBody, {
    managerId: 'MANAGER-1',
    managerName: 'Manager One',
    decision: 'APPROVE',
    note: 'Approved',
  });
  assert.equal(result.purchaseRequest.id, 'PR-1');
  assert.equal(result.purchaseRequest.decisionNote, undefined);
  assert.equal(result.purchaseRequest.quote.supplierId, undefined);
  assert.equal(result.jobDetail.revisit, null);
});

test('aborted backend requests preserve ApiError cancellation behavior', async () => {
  globalThis.fetch = async (_input, init) => {
    if (init?.signal?.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError');
    }
    return jsonResponse([]);
  };

  const controller = new AbortController();
  controller.abort();

  await assert.rejects(
    backendServices.jobs.listAllJobs({ signal: controller.signal }),
    (error: unknown) => error instanceof ApiError && error.code === 'REQUEST_ABORTED',
  );
});