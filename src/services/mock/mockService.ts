import { ApiError } from '@/src/services/apiClient';
import type { FixFlowDataServices, QueryOptions } from '@/src/services/contracts';
import {
  MOCK_AUDIT_LOGS,
  MOCK_INVENTORY_CHECKS,
  MOCK_JOBS,
  MOCK_PURCHASE_REQUESTS,
  MOCK_REVISITS,
  MOCK_SLA_ALERTS,
  MOCK_VISIT_REPORTS,
} from '@/src/services/mock/mockData';
import type {
  ManagerDashboardSummary,
  PurchaseRequest,
  ServiceJob,
  ServiceJobDetail,
} from '@/src/types/domain';

const SIMULATED_LATENCY_MS = 220;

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

/**
 * Derives relational flags and totals from the centralized mock collections so
 * technician and manager views always reflect consistent underlying records.
 */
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
  return MOCK_JOBS.map(hydrateJob);
}

function getHydratedPurchaseRequests(): PurchaseRequest[] {
  return MOCK_PURCHASE_REQUESTS.map(hydratePurchaseRequest);
}

/**
 * Separated read-only mock service implementation for Phase 1 frontend foundation.
 * Does not execute mutating business workflows or fabricate backend persistence.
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
        visitReports: MOCK_VISIT_REPORTS.filter((report) => report.jobId === jobId),
        latestInventoryCheck: MOCK_INVENTORY_CHECKS[jobId] ?? null,
        purchaseRequests: getHydratedPurchaseRequests().filter(
          (request) => request.jobId === jobId,
        ),
        revisit: MOCK_REVISITS.find((revisit) => revisit.jobId === jobId) ?? null,
        slaAlerts: MOCK_SLA_ALERTS.filter((alert) => alert.jobId === jobId),
        auditTrail: MOCK_AUDIT_LOGS.filter((entry) => entry.jobId === jobId),
      });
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
