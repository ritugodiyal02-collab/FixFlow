import { ApiError } from '@/src/services/apiClient';
import type { FixFlowDataServices, QueryOptions } from '@/src/services/contracts';
import {
  INITIAL_MOCK_AUDIT_LOGS,
  INITIAL_MOCK_JOBS,
  INITIAL_MOCK_VISIT_REPORTS,
  MOCK_INVENTORY_CHECKS,
  MOCK_PURCHASE_REQUESTS,
  MOCK_REVISITS,
  MOCK_SLA_ALERTS,
  MOCK_SPARE_PARTS_CATALOG,
} from '@/src/services/mock/mockData';
import {
  deriveJobStatusFromVisitOutcome,
  validateVisitReportInput,
} from '@/src/services/visitValidation';
import type {
  ApplianceCategory,
  AuditLogEntry,
  CreateVisitReportInput,
  ManagerDashboardSummary,
  PurchaseRequest,
  ServiceJob,
  ServiceJobDetail,
  SubmitVisitReportResult,
  VisitReport,
} from '@/src/types/domain';
import { formatVisitOutcome } from '@/src/utils/format';

const SIMULATED_LATENCY_MS = 180;

// In-memory mock store shared across Technician and Manager views during a browser session.
// Not persisted to Firestore or the Python FastAPI backend.
let jobsStore: ServiceJob[] = structuredClone(INITIAL_MOCK_JOBS);
let visitReportsStore: VisitReport[] = structuredClone(INITIAL_MOCK_VISIT_REPORTS);
let auditLogsStore: AuditLogEntry[] = structuredClone(INITIAL_MOCK_AUDIT_LOGS);
let nextVisitSequence = 505;
let nextAuditSequence = 7010;

export function resetMockStore(): void {
  jobsStore = structuredClone(INITIAL_MOCK_JOBS);
  visitReportsStore = structuredClone(INITIAL_MOCK_VISIT_REPORTS);
  auditLogsStore = structuredClone(INITIAL_MOCK_AUDIT_LOGS);
  nextVisitSequence = 505;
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
  return {
    ...request,
    totalAmountInr: request.quantity * request.quote.unitPriceInr,
  };
}

function hydrateJob(job: ServiceJob): ServiceJob {
  const pendingPr = MOCK_PURCHASE_REQUESTS.find(
    (pr) => pr.jobId === job.id && pr.status === 'PENDING_APPROVAL',
  );
  const hasOpenSlaAlert = MOCK_SLA_ALERTS.some(
    (alert) => alert.jobId === job.id && alert.status === 'OPEN',
  );

  return {
    ...job,
    pendingPurchaseRequestId: pendingPr?.id,
    hasOpenSlaAlert,
  };
}

function getHydratedJobs(): ServiceJob[] {
  return jobsStore.map(hydrateJob);
}

function getHydratedPurchaseRequests(): PurchaseRequest[] {
  return MOCK_PURCHASE_REQUESTS.map(hydratePurchaseRequest);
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
    latestInventoryCheck: MOCK_INVENTORY_CHECKS[jobId] ?? null,
    purchaseRequests: getHydratedPurchaseRequests().filter((request) => request.jobId === jobId),
    revisit: MOCK_REVISITS.find((revisit) => revisit.jobId === jobId) ?? null,
    slaAlerts: MOCK_SLA_ALERTS.filter((alert) => alert.jobId === jobId),
    auditTrail: auditLogsStore.filter((entry) => entry.jobId === jobId),
  });
}

/**
 * Separated in-memory mock service layer.
 * Enforces deterministic validation and consistent state updates across technician and manager
 * views while staying strictly isolated for drop-in replacement by the Python FastAPI backend.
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
        ? MOCK_SPARE_PARTS_CATALOG.filter((part) => part.category === category)
        : MOCK_SPARE_PARTS_CATALOG;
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

      const nowIso = new Date().toISOString();
      const visitId = `VR-${nextVisitSequence++}`;
      const auditId = `AUD-${nextAuditSequence++}`;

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

      const nextStatus = deriveJobStatusFromVisitOutcome(input.outcome);
      jobsStore[jobIndex] = {
        ...jobsStore[jobIndex],
        status: nextStatus,
        updatedAtIso: nowIso,
      };

      visitReportsStore = [newReport, ...visitReportsStore];

      const partSummary = trimmedPartName
        ? ` Required part: ${trimmedPartName} (Qty ${normalizedQuantity ?? 1}).`
        : '';
      const newAuditEntry: AuditLogEntry = {
        id: auditId,
        jobId,
        timestampIso: nowIso,
        actorName: input.technicianName,
        actorRole: 'technician',
        channel: 'TECHNICIAN_UI',
        action: 'record_visit',
        outcome: 'SUCCESS',
        summary: `Recorded visit ${visitId} (${formatVisitOutcome(input.outcome)}) via mock service.${partSummary}`,
      };
      auditLogsStore = [newAuditEntry, ...auditLogsStore];

      return {
        visitReport: clone(newReport),
        jobDetail: buildJobDetailSync(jobId),
      };
    },
  },

  approvals: {
    async listPurchaseRequests(options?: QueryOptions) {
      await wait(SIMULATED_LATENCY_MS, options?.signal);
      return clone(getHydratedPurchaseRequests());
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
