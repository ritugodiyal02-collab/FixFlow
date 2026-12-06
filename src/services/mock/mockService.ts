import { ApiError } from '@/src/services/apiClient';
import type { FixFlowDataServices, QueryOptions } from '@/src/services/contracts';
import {
  assertAuthorisedPurchaseDecision,
  deriveJobStatusAfterPurchaseDecision,
  deriveJobStatusAfterVisit,
  evaluateInventoryForVisit,
  findDuplicatePendingPurchaseRequest,
} from '@/src/services/inventoryProcurement';
import {
  INITIAL_MOCK_AUDIT_LOGS,
  INITIAL_MOCK_INVENTORY,
  INITIAL_MOCK_INVENTORY_CHECKS,
  INITIAL_MOCK_JOBS,
  INITIAL_MOCK_PURCHASE_REQUESTS,
  INITIAL_MOCK_REVISITS,
  INITIAL_MOCK_VISIT_REPORTS,
  MOCK_SLA_ALERTS,
} from '@/src/services/mock/mockData';
import {
  assertValidRevisitScheduleRequest,
  evaluateRevisitEligibility,
  generateSyntheticRevisitSlots,
} from '@/src/services/revisitScheduling';
import { validateVisitReportInput } from '@/src/services/visitValidation';
import type {
  ApplianceCategory,
  AuditLogEntry,
  CreateVisitReportInput,
  DecidePurchaseRequestInput,
  DecidePurchaseRequestResult,
  InventoryCheckSummary,
  InventoryPart,
  ManagerDashboardSummary,
  PurchaseRequest,
  RevisitSchedule,
  ScheduleRevisitInput,
  ScheduleRevisitResult,
  ServiceJob,
  ServiceJobDetail,
  SubmitVisitReportResult,
  VisitReport,
} from '@/src/types/domain';
import { formatInr, formatVisitOutcome } from '@/src/utils/format';

const SIMULATED_LATENCY_MS = 180;

// In-memory mock store shared across Technician and Manager views during a browser session.
// Not persisted to Firestore or the Python FastAPI backend.
let jobsStore: ServiceJob[] = structuredClone(INITIAL_MOCK_JOBS);
let inventoryStore: InventoryPart[] = structuredClone(INITIAL_MOCK_INVENTORY);
let visitReportsStore: VisitReport[] = structuredClone(INITIAL_MOCK_VISIT_REPORTS);
let inventoryChecksStore: Record<string, InventoryCheckSummary> = structuredClone(
  INITIAL_MOCK_INVENTORY_CHECKS,
);
let purchaseRequestsStore: PurchaseRequest[] = structuredClone(INITIAL_MOCK_PURCHASE_REQUESTS);
let revisitsStore: RevisitSchedule[] = structuredClone(INITIAL_MOCK_REVISITS);
let auditLogsStore: AuditLogEntry[] = structuredClone(INITIAL_MOCK_AUDIT_LOGS);
const inFlightPurchaseDecisions = new Set<string>();
const inFlightRevisitSchedules = new Set<string>();

let nextVisitSequence = 505;
let nextPurchaseSequence = 9014;
let nextRevisitSequence = 302;
let nextQuoteSequence = 4501;
let nextAuditSequence = 7010;

export function resetMockStore(): void {
  jobsStore = structuredClone(INITIAL_MOCK_JOBS);
  inventoryStore = structuredClone(INITIAL_MOCK_INVENTORY);
  visitReportsStore = structuredClone(INITIAL_MOCK_VISIT_REPORTS);
  inventoryChecksStore = structuredClone(INITIAL_MOCK_INVENTORY_CHECKS);
  purchaseRequestsStore = structuredClone(INITIAL_MOCK_PURCHASE_REQUESTS);
  revisitsStore = structuredClone(INITIAL_MOCK_REVISITS);
  auditLogsStore = structuredClone(INITIAL_MOCK_AUDIT_LOGS);
  inFlightPurchaseDecisions.clear();
  inFlightRevisitSchedules.clear();
  nextVisitSequence = 505;
  nextPurchaseSequence = 9014;
  nextRevisitSequence = 302;
  nextQuoteSequence = 4501;
  nextAuditSequence = 7010;
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ApiError('Request cancelled.', 0, 'REQUEST_ABORTED'));
      return;
    }

    const timer = globalThis.setTimeout(() => {
      resolve();
    }, ms);

    signal?.addEventListener(
      'abort',
      () => {
        globalThis.clearTimeout(timer);
        reject(new ApiError('Request cancelled.', 0, 'REQUEST_ABORTED'));
      },
      { once: true },
    );
  });
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function hydratePurchaseRequest(request: PurchaseRequest): PurchaseRequest {
  const orderQty = request.shortageQuantity ?? request.quantity;
  return {
    ...request,
    quantity: orderQty,
    totalAmountInr: orderQty * request.quote.unitPriceInr,
  };
}

function hydrateJob(job: ServiceJob): ServiceJob {
  const pendingPr = purchaseRequestsStore.find(
    (pr) => pr.jobId === job.id && pr.status === 'PENDING_APPROVAL',
  );
  const confirmedRevisit = revisitsStore.find(
    (revisit) => revisit.jobId === job.id && revisit.status === 'CONFIRMED',
  );
  const hasOpenSlaAlert = MOCK_SLA_ALERTS.some(
    (alert) => alert.jobId === job.id && alert.status === 'OPEN',
  );

  return {
    ...job,
    pendingPurchaseRequestId: pendingPr?.id,
    confirmedRevisitWindow: confirmedRevisit?.proposedWindow,
    hasOpenSlaAlert,
  };
}

function getHydratedJobs(): ServiceJob[] {
  return jobsStore.map(hydrateJob);
}

function getHydratedPurchaseRequests(): PurchaseRequest[] {
  return purchaseRequestsStore.map(hydratePurchaseRequest);
}

function appendAuditEntry(entry: Omit<AuditLogEntry, 'id'>): AuditLogEntry {
  const created: AuditLogEntry = {
    id: `AUD-${nextAuditSequence++}`,
    ...entry,
  };
  auditLogsStore = [created, ...auditLogsStore];
  return created;
}

function buildJobDetailSync(jobId: string): ServiceJobDetail {
  const job = getHydratedJobs().find((item) => item.id === jobId);

  if (!job) {
    throw new ApiError(
      `Service job "${jobId}" was not found in the prototype dataset.`,
      404,
      'JOB_NOT_FOUND',
    );
  }

  return clone({
    job,
    visitReports: visitReportsStore.filter((report) => report.jobId === jobId),
    latestInventoryCheck: inventoryChecksStore[jobId] ?? null,
    purchaseRequests: getHydratedPurchaseRequests().filter((request) => request.jobId === jobId),
    revisit: revisitsStore.find((revisit) => revisit.jobId === jobId) ?? null,
    slaAlerts: MOCK_SLA_ALERTS.filter((alert) => alert.jobId === jobId),
    auditTrail: auditLogsStore.filter((entry) => entry.jobId === jobId),
  });
}

/**
 * Separated in-memory mock service layer.
 * Enforces deterministic validation, inventory checks, shortage-based procurement requests,
 * and manager-only approvals across technician and manager views while staying isolated
 * for drop-in replacement by the Python FastAPI backend.
 */
export const mockServices: FixFlowDataServices = {
  jobs: {
    async listTechnicianJobs(technicianId: string, options?: QueryOptions) {
      await wait(SIMULATED_LATENCY_MS, options?.signal);
      return clone(
        getHydratedJobs().filter((job) => job.assignedTechnician.id === technicianId),
      );
    },

    async listAllJobs(options?: QueryOptions) {
      await wait(SIMULATED_LATENCY_MS, options?.signal);
      return clone(getHydratedJobs());
    },

    async getJobDetail(jobId: string, options?: QueryOptions): Promise<ServiceJobDetail> {
      await wait(SIMULATED_LATENCY_MS, options?.signal);
      return buildJobDetailSync(jobId);
    },

    async listSpareParts(category?: ApplianceCategory, options?: QueryOptions) {
      await wait(80, options?.signal);
      const filtered = category
        ? inventoryStore.filter((part) => part.category === category)
        : inventoryStore;
      return clone(filtered);
    },

    async submitVisitReport(
      jobId: string,
      input: CreateVisitReportInput,
      options?: QueryOptions,
    ): Promise<SubmitVisitReportResult> {
      await wait(SIMULATED_LATENCY_MS, options?.signal);

      const jobIndex = jobsStore.findIndex((item) => item.id === jobId);
      if (jobIndex === -1) {
        throw new ApiError(
          `Service job "${jobId}" was not found in the prototype dataset.`,
          404,
          'JOB_NOT_FOUND',
        );
      }

      const validation = validateVisitReportInput(input);
      if (!validation.isValid) {
        throw new ApiError(
          'Visit report contains invalid or missing required fields.',
          422,
          'VALIDATION_ERROR',
          validation.errors,
        );
      }

      const job = jobsStore[jobIndex];
      const nowIso = new Date().toISOString();
      const visitId = `VR-${nextVisitSequence++}`;

      const trimmedPartName = input.requiredPartName?.trim() || undefined;
      const trimmedPartSku = trimmedPartName ? input.requiredPartSku?.trim() || undefined : undefined;
      const normalizedQuantity =
        trimmedPartName && typeof input.requiredQuantity === 'number'
          ? input.requiredQuantity
          : undefined;

      const newReport: VisitReport = {
        id: visitId,
        jobId,
        technicianId: input.technicianId,
        technicianName: input.technicianName,
        visitDateTimeIso: new Date(input.visitDateTimeIso).toISOString(),
        outcome: input.outcome,
        workPerformed: input.workPerformed.trim(),
        observations: input.observations.trim(),
        diagnosis: input.diagnosis.trim(),
        incompleteReason:
          input.outcome === 'INCOMPLETE' ? input.incompleteReason?.trim() : undefined,
        requiredPartSku: trimmedPartSku,
        requiredPartName: trimmedPartName,
        requiredQuantity: normalizedQuantity,
        additionalNotes: input.additionalNotes?.trim() || undefined,
        recordedAtIso: nowIso,
        sourceChannel: 'TECHNICIAN_UI',
      };

      visitReportsStore = [newReport, ...visitReportsStore];

      const partSummary = trimmedPartName
        ? ` Required part: ${trimmedPartName} (Qty ${normalizedQuantity ?? 1}).`
        : '';
      appendAuditEntry({
        jobId,
        visitReportId: visitId,
        timestampIso: nowIso,
        actorName: input.technicianName,
        actorRole: 'technician',
        channel: 'TECHNICIAN_UI',
        action: 'record_visit',
        outcome: 'SUCCESS',
        summary: `Recorded visit ${visitId} (${formatVisitOutcome(input.outcome)}) via mock service.${partSummary}`,
      });

      let inventoryCheck: InventoryCheckSummary | null = null;
      let purchaseRequest: PurchaseRequest | null = null;
      let duplicatePurchaseRequestPrevented = false;

      // Phase 2: Automatic non-deducting inventory check + shortage-based procurement request
      if (input.outcome === 'INCOMPLETE' && trimmedPartName && normalizedQuantity) {
        const evaluation = evaluateInventoryForVisit({
          inventory: inventoryStore,
          job,
          visitReportId: visitId,
          partSku: trimmedPartSku,
          partName: trimmedPartName,
          requiredQuantity: normalizedQuantity,
          checkedAtIso: nowIso,
          quoteSequence: nextQuoteSequence++,
        });

        inventoryCheck = evaluation.check;
        inventoryChecksStore[jobId] = inventoryCheck;

        appendAuditEntry({
          jobId,
          visitReportId: visitId,
          timestampIso: nowIso,
          actorName: input.technicianName,
          actorRole: 'technician',
          channel: 'SYSTEM',
          action: 'check_stock',
          outcome: 'SUCCESS',
          summary: evaluation.hasShortage
            ? `Inventory check for ${inventoryCheck.partId} (visit ${visitId}): required ${inventoryCheck.requiredQuantity}, available ${inventoryCheck.availableQuantity}, shortage ${inventoryCheck.shortageQuantity} unit(s) at ${inventoryCheck.warehouseLocation}. Stock not deducted.`
            : `Inventory check for ${inventoryCheck.partId} (visit ${visitId}): sufficient stock available (${inventoryCheck.availableQuantity} on hand for ${inventoryCheck.requiredQuantity} required) at ${inventoryCheck.warehouseLocation}. No purchase request required.`,
        });

        if (evaluation.hasShortage) {
          const existingPending = findDuplicatePendingPurchaseRequest(
            purchaseRequestsStore,
            jobId,
            inventoryCheck.partId,
            inventoryCheck.partName,
          );

          if (existingPending) {
            duplicatePurchaseRequestPrevented = true;
            purchaseRequest = hydratePurchaseRequest(existingPending);

            appendAuditEntry({
              jobId,
              visitReportId: visitId,
              purchaseRequestId: existingPending.id,
              timestampIso: nowIso,
              actorName: input.technicianName,
              actorRole: 'system',
              channel: 'SYSTEM',
              action: 'prevent_duplicate_purchase_request',
              outcome: 'SUCCESS',
              summary: `Skipped duplicate purchase request for ${inventoryCheck.partId} on ${jobId}; pending request ${existingPending.id} already awaits manager approval.`,
            });
          } else {
            const prId = `PR-${nextPurchaseSequence++}`;
            const orderQty = inventoryCheck.shortageQuantity;
            const totalAmountInr = orderQty * evaluation.quote.unitPriceInr;

            const createdPr: PurchaseRequest = {
              id: prId,
              jobId,
              visitReportId: visitId,
              jobTitle: job.title,
              applianceSummary: `${job.appliance.brand} ${job.appliance.modelNumber}`,
              requestedByTechnicianId: input.technicianId,
              requestedByTechnicianName: input.technicianName,
              partId: inventoryCheck.partId,
              partSku: inventoryCheck.partSku,
              partName: inventoryCheck.partName,
              requiredQuantity: inventoryCheck.requiredQuantity,
              availableQuantity: inventoryCheck.availableQuantity,
              shortageQuantity: inventoryCheck.shortageQuantity,
              quantity: orderQty,
              compatibilityVerified: inventoryCheck.compatibilityVerified,
              compatibleModels: evaluation.compatibleModels,
              quote: evaluation.quote,
              totalAmountInr,
              status: 'PENDING_APPROVAL',
              requestedAtIso: nowIso,
            };

            purchaseRequestsStore = [createdPr, ...purchaseRequestsStore];
            purchaseRequest = hydratePurchaseRequest(createdPr);

            appendAuditEntry({
              jobId,
              visitReportId: visitId,
              purchaseRequestId: prId,
              timestampIso: nowIso,
              actorName: input.technicianName,
              actorRole: 'technician',
              channel: 'SYSTEM',
              action: 'create_purchase_request',
              outcome: 'SUCCESS',
              summary: `Created ${prId} for shortage of ${orderQty}x ${createdPr.partId} (required ${createdPr.requiredQuantity}, available ${createdPr.availableQuantity}, est. ${formatInr(totalAmountInr)} via ${createdPr.quote.supplierName}) linked to visit ${visitId}. Status: PENDING_APPROVAL.`,
            });
          }
        }
      }

      const hasPendingApprovalForJob = purchaseRequestsStore.some(
        (pr) => pr.jobId === jobId && pr.status === 'PENDING_APPROVAL',
      );
      const nextStatus = deriveJobStatusAfterVisit({
        outcome: input.outcome,
        hasPendingApprovalForJob,
      });

      jobsStore[jobIndex] = {
        ...jobsStore[jobIndex],
        status: nextStatus,
        updatedAtIso: nowIso,
      };

      return {
        visitReport: clone(newReport),
        inventoryCheck: clone(inventoryCheck),
        purchaseRequest: clone(purchaseRequest),
        duplicatePurchaseRequestPrevented,
        jobDetail: buildJobDetailSync(jobId),
      };
    },
  },

  inventory: {
    async listInventoryParts(category?: ApplianceCategory, options?: QueryOptions) {
      await wait(SIMULATED_LATENCY_MS, options?.signal);
      const filtered = category
        ? inventoryStore.filter((part) => part.category === category)
        : inventoryStore;
      return clone(filtered);
    },
  },

  approvals: {
    async listPurchaseRequests(options?: QueryOptions) {
      await wait(SIMULATED_LATENCY_MS, options?.signal);
      return clone(getHydratedPurchaseRequests());
    },

    async decidePurchaseRequest(
      requestId: string,
      input: DecidePurchaseRequestInput,
      options?: QueryOptions,
    ): Promise<DecidePurchaseRequestResult> {
      if (inFlightPurchaseDecisions.has(requestId)) {
        throw new ApiError(
          `A decision for purchase request ${requestId} is already being processed.`,
          409,
          'DUPLICATE_DECISION_IN_PROGRESS',
        );
      }

      inFlightPurchaseDecisions.add(requestId);
      try {
        await wait(SIMULATED_LATENCY_MS, options?.signal);

        const prIndex = purchaseRequestsStore.findIndex((item) => item.id === requestId);
        if (prIndex === -1) {
          throw new ApiError(
            `Purchase request "${requestId}" was not found in the prototype dataset.`,
            404,
            'PURCHASE_REQUEST_NOT_FOUND',
          );
        }

        const existingPr = purchaseRequestsStore[prIndex];
        const nowIso = new Date().toISOString();

        try {
          assertAuthorisedPurchaseDecision(existingPr, input);
        } catch (err) {
          if (err instanceof ApiError && err.code === 'FORBIDDEN') {
            appendAuditEntry({
              jobId: existingPr.jobId,
              visitReportId: existingPr.visitReportId,
              purchaseRequestId: existingPr.id,
              timestampIso: nowIso,
              actorName: input.actor.name,
              actorRole: input.actor.role,
              channel: 'TECHNICIAN_UI',
              action:
                input.decision === 'APPROVE'
                  ? 'approve_purchase_request'
                  : 'reject_purchase_request',
              outcome: 'DENIED',
              summary: `Denied unauthorised ${input.decision.toLowerCase()} attempt on ${existingPr.id} by ${input.actor.name} (role: ${input.actor.role}).`,
            });
          }
          throw err;
        }

        const nextPrStatus = input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
        const trimmedNote = input.note?.trim() || undefined;

        const updatedPr: PurchaseRequest = {
          ...existingPr,
          status: nextPrStatus,
          decidedByManagerId: input.actor.id,
          decidedByManagerName: input.actor.name,
          decidedAtIso: nowIso,
          decisionNote: trimmedNote,
        };
        purchaseRequestsStore[prIndex] = updatedPr;

        const jobIndex = jobsStore.findIndex((item) => item.id === existingPr.jobId);
        if (jobIndex !== -1) {
          const remainingPending = purchaseRequestsStore.filter(
            (pr) => pr.jobId === existingPr.jobId && pr.status === 'PENDING_APPROVAL',
          ).length;
          const nextJobStatus = deriveJobStatusAfterPurchaseDecision(
            jobsStore[jobIndex].status,
            remainingPending,
          );
          jobsStore[jobIndex] = {
            ...jobsStore[jobIndex],
            status: nextJobStatus,
            updatedAtIso: nowIso,
          };
        }

        const noteSegment = trimmedNote
          ? nextPrStatus === 'REJECTED'
            ? ` Rejection reason: "${trimmedNote}".`
            : ` Approval note: "${trimmedNote}".`
          : '';
        const visitSegment = existingPr.visitReportId
          ? ` (visit ${existingPr.visitReportId})`
          : '';
        appendAuditEntry({
          jobId: existingPr.jobId,
          visitReportId: existingPr.visitReportId,
          purchaseRequestId: existingPr.id,
          timestampIso: nowIso,
          actorName: input.actor.name,
          actorRole: 'manager',
          channel: 'MANAGER_UI',
          action:
            input.decision === 'APPROVE' ? 'approve_purchase_request' : 'reject_purchase_request',
          outcome: 'SUCCESS',
          summary: `${nextPrStatus === 'APPROVED' ? 'Approved' : 'Rejected'} ${existingPr.id} for ${existingPr.shortageQuantity}x ${existingPr.partId} (${formatInr(existingPr.totalAmountInr)})${visitSegment} via mock approval workflow.${noteSegment}`,
        });

        return {
          purchaseRequest: clone(hydratePurchaseRequest(updatedPr)),
          jobDetail: buildJobDetailSync(existingPr.jobId),
        };
      } finally {
        inFlightPurchaseDecisions.delete(requestId);
      }
    },
  },

  revisits: {
    async getAvailableSlots(jobId: string, options?: QueryOptions) {
      await wait(100, options?.signal);
      const job = getHydratedJobs().find((item) => item.id === jobId);
      if (!job) {
        throw new ApiError(
          `Service job "${jobId}" was not found in the prototype dataset.`,
          404,
          'JOB_NOT_FOUND',
        );
      }

      const jobPurchaseRequests = getHydratedPurchaseRequests().filter((pr) => pr.jobId === jobId);
      const existingRevisit = revisitsStore.find((revisit) => revisit.jobId === jobId) ?? null;

      const eligibility = evaluateRevisitEligibility({
        job,
        latestInventoryCheck: inventoryChecksStore[jobId] ?? null,
        purchaseRequests: jobPurchaseRequests,
        existingRevisit,
      });

      const slots = generateSyntheticRevisitSlots({
        job,
        existingRevisits: revisitsStore,
      });

      return clone({ eligibility, slots });
    },

    async scheduleRevisit(
      jobId: string,
      input: ScheduleRevisitInput,
      options?: QueryOptions,
    ): Promise<ScheduleRevisitResult> {
      if (inFlightRevisitSchedules.has(jobId)) {
        throw new ApiError(
          `A revisit confirmation for ${jobId} is already in progress.`,
          409,
          'DUPLICATE_REVISIT_IN_PROGRESS',
        );
      }

      inFlightRevisitSchedules.add(jobId);
      try {
        await wait(SIMULATED_LATENCY_MS, options?.signal);

        const jobIndex = jobsStore.findIndex((item) => item.id === jobId);
        if (jobIndex === -1) {
          throw new ApiError(
            `Service job "${jobId}" was not found in the prototype dataset.`,
            404,
            'JOB_NOT_FOUND',
          );
        }

        const job = hydrateJob(jobsStore[jobIndex]);
        const jobPurchaseRequests = getHydratedPurchaseRequests().filter(
          (pr) => pr.jobId === jobId,
        );
        const existingRevisit = revisitsStore.find((revisit) => revisit.jobId === jobId) ?? null;

        const eligibility = evaluateRevisitEligibility({
          job,
          latestInventoryCheck: inventoryChecksStore[jobId] ?? null,
          purchaseRequests: jobPurchaseRequests,
          existingRevisit,
        });

        const slots = generateSyntheticRevisitSlots({
          job,
          existingRevisits: revisitsStore,
        });

        const selectedSlot = assertValidRevisitScheduleRequest({
          eligibility,
          slots,
          input,
        });

        const nowIso = new Date().toISOString();
        const revisitId = `RV-${nextRevisitSequence++}`;
        const trimmedNotes = input.notes?.trim() || undefined;

        const createdRevisit: RevisitSchedule = {
          id: revisitId,
          jobId,
          slotId: selectedSlot.id,
          dateLabel: selectedSlot.dateLabel,
          timeWindow: selectedSlot.timeWindow,
          proposedWindow: selectedSlot.windowLabel,
          technicianId: input.technicianId,
          technicianName: input.technicianName,
          status: 'CONFIRMED',
          technicianConfirmed: true,
          customerConfirmed: true,
          customerConfirmationStatus: 'SYNTHETIC_CONFIRMED',
          linkedPurchaseRequestId: eligibility.linkedPurchaseRequestId,
          scheduledAtIso: nowIso,
          updatedAtIso: nowIso,
          notes: trimmedNotes,
        };

        revisitsStore = [createdRevisit, ...revisitsStore];

        jobsStore[jobIndex] = {
          ...jobsStore[jobIndex],
          status: 'REVISIT_SCHEDULED',
          scheduledSlot: selectedSlot.windowLabel,
          updatedAtIso: nowIso,
        };

        const prSegment = eligibility.linkedPurchaseRequestId
          ? ` (after approved ${eligibility.linkedPurchaseRequestId})`
          : ' (required part available in stock)';

        appendAuditEntry({
          jobId,
          purchaseRequestId: eligibility.linkedPurchaseRequestId,
          timestampIso: nowIso,
          actorName: input.technicianName,
          actorRole: 'technician',
          channel: 'TECHNICIAN_UI',
          action: 'schedule_revisit',
          outcome: 'SUCCESS',
          summary: `Scheduled revisit ${revisitId} for ${selectedSlot.windowLabel}${prSegment}. Synthetic customer confirmation recorded in mock workflow (no external SMS/WhatsApp/email sent).`,
        });

        return {
          revisit: clone(createdRevisit),
          jobDetail: buildJobDetailSync(jobId),
        };
      } finally {
        inFlightRevisitSchedules.delete(jobId);
      }
    },
  },

  slaAlerts: {
    async listSlaAlerts(options?: QueryOptions) {
      await wait(SIMULATED_LATENCY_MS, options?.signal);
      return clone(MOCK_SLA_ALERTS);
    },
  },

  dashboard: {
    async getManagerSummary(options?: QueryOptions): Promise<ManagerDashboardSummary> {
      await wait(SIMULATED_LATENCY_MS, options?.signal);
      const jobs = getHydratedJobs();
      const purchaseRequests = getHydratedPurchaseRequests();

      const activeJobsCount = jobs.filter((job) => job.status !== 'COMPLETED').length;
      const incompleteJobsCount = jobs.filter(
        (job) =>
          job.status === 'INCOMPLETE_PART_REQUIRED' || job.status === 'AWAITING_APPROVAL',
      ).length;
      const pendingApprovals = purchaseRequests.filter(
        (pr) => pr.status === 'PENDING_APPROVAL',
      );
      const openSlaAlertsCount = MOCK_SLA_ALERTS.filter(
        (alert) => alert.status === 'OPEN',
      ).length;
      const revisitsScheduledCount = jobs.filter(
        (job) => job.status === 'REVISIT_SCHEDULED',
      ).length;
      const pendingApprovalValueInr = pendingApprovals.reduce(
        (sum, pr) => sum + pr.totalAmountInr,
        0,
      );

      return {
        activeJobsCount,
        incompleteJobsCount,
        pendingApprovalsCount: pendingApprovals.length,
        openSlaAlertsCount,
        revisitsScheduledCount,
        pendingApprovalValueInr,
      };
    },
  },
};
