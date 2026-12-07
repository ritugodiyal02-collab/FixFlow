import { ApiError, apiClient } from '@/src/services/apiClient';
import type { FixFlowDataServices, QueryOptions } from '@/src/services/contracts';
import type {
  ApplianceCategory,
  CreateVisitReportInput,
  DecidePurchaseRequestInput,
  DecidePurchaseRequestResult,
  InventoryCheckSummary,
  InventoryPart,
  ManagerDashboardSummary,
  PurchaseRequest,
  RevisitEligibility,
  ServiceJob,
  ServiceJobDetail,
  SlaAlert,
  SparePartCatalogItem,
  SubmitVisitReportResult,
  SupplierQuote,
  VisitReport,
} from '@/src/types/domain';

type BackendServiceJob = Omit<ServiceJob, 'pendingPurchaseRequestId'> & {
  pendingPurchaseRequestId: string | null;
};

type BackendVisitReport = Omit<
  VisitReport,
  | 'incompleteReason'
  | 'requiredPartSku'
  | 'requiredPartName'
  | 'requiredQuantity'
  | 'additionalNotes'
> & {
  incompleteReason: string | null;
  requiredPartSku: string | null;
  requiredPartName: string | null;
  requiredQuantity: number | null;
  additionalNotes: string | null;
};

type BackendSupplierQuote = Omit<SupplierQuote, 'supplierId' | 'supplierContact'> & {
  supplierId?: string | null;
  supplierContact?: string | null;
};

type BackendPurchaseRequest = Omit<
  PurchaseRequest,
  'decidedByManagerId' | 'decisionNote' | 'quote'
> & {
  decidedByManagerId: string | null;
  decisionNote: string | null;
  quote: BackendSupplierQuote;
};

type BackendJobDetail = Omit<
  ServiceJobDetail,
  'job' | 'visitReports' | 'purchaseRequests'
> & {
  job: BackendServiceJob;
  visitReports: BackendVisitReport[];
  purchaseRequests: BackendPurchaseRequest[];
};

interface BackendSubmitVisitReportResponse {
  visitReport: BackendVisitReport;
  inventoryCheck: InventoryCheckSummary | null;
  purchaseRequest: BackendPurchaseRequest | null;
  duplicatePurchaseRequestPrevented: boolean;
  jobDetail: BackendJobDetail;
}

interface BackendDecisionResponse {
  purchaseRequest: BackendPurchaseRequest;
  jobDetail: BackendJobDetail;
}

function mapJob(job: BackendServiceJob): ServiceJob {
  return {
    ...job,
    pendingPurchaseRequestId: job.pendingPurchaseRequestId ?? undefined,
  };
}

function mapVisitReport(report: BackendVisitReport): VisitReport {
  return {
    ...report,
    incompleteReason: report.incompleteReason ?? undefined,
    requiredPartSku: report.requiredPartSku ?? undefined,
    requiredPartName: report.requiredPartName ?? undefined,
    requiredQuantity: report.requiredQuantity ?? undefined,
    additionalNotes: report.additionalNotes ?? undefined,
  };
}

function mapPurchaseRequest(request: BackendPurchaseRequest): PurchaseRequest {
  return {
    ...request,
    decidedByManagerId: request.decidedByManagerId ?? undefined,
    decisionNote: request.decisionNote ?? undefined,
    quote: {
      ...request.quote,
      supplierId: request.quote.supplierId ?? undefined,
      supplierContact: request.quote.supplierContact ?? undefined,
    },
  };
}

function mapJobDetail(detail: BackendJobDetail): ServiceJobDetail {
  return {
    ...detail,
    job: mapJob(detail.job),
    visitReports: detail.visitReports.map(mapVisitReport),
    purchaseRequests: detail.purchaseRequests.map(mapPurchaseRequest),
  };
}

function toVisitReportRequest(input: CreateVisitReportInput): CreateVisitReportInput {
  return {
    technicianId: input.technicianId,
    technicianName: input.technicianName,
    visitDateTimeIso: input.visitDateTimeIso,
    workPerformed: input.workPerformed,
    observations: input.observations,
    diagnosis: input.diagnosis,
    outcome: input.outcome,
    incompleteReason: input.incompleteReason,
    requiredPartSku: input.requiredPartSku,
    requiredPartName: input.requiredPartName,
    requiredQuantity: input.requiredQuantity,
    additionalNotes: input.additionalNotes,
  };
}

function requestOptions(options?: QueryOptions) {
  return { signal: options?.signal };
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new ApiError('Request was cancelled.', 0, 'REQUEST_ABORTED');
  }
}

export const backendServices: FixFlowDataServices = {
  jobs: {
    async listTechnicianJobs(technicianId, options) {
      const jobs = await apiClient.get<BackendServiceJob[]>('/api/jobs', {
        ...requestOptions(options),
        query: { technicianId },
      });
      return jobs.map(mapJob);
    },

    async listAllJobs(options) {
      const jobs = await apiClient.get<BackendServiceJob[]>(
        '/api/jobs',
        requestOptions(options),
      );
      return jobs.map(mapJob);
    },

    async getJobDetail(jobId, options) {
      const detail = await apiClient.get<BackendJobDetail>(
        `/api/jobs/${encodeURIComponent(jobId)}`,
        requestOptions(options),
      );
      return mapJobDetail(detail);
    },

    async listSpareParts(category?: ApplianceCategory, options?: QueryOptions) {
      return apiClient.get<SparePartCatalogItem[]>('/api/inventory', {
        ...requestOptions(options),
        query: { category },
      });
    },

    async submitVisitReport(jobId, input, options) {
      const response = await apiClient.post<BackendSubmitVisitReportResponse>(
        `/api/jobs/${encodeURIComponent(jobId)}/visits`,
        toVisitReportRequest(input),
        requestOptions(options),
      );
      return {
        visitReport: mapVisitReport(response.visitReport),
        inventoryCheck: response.inventoryCheck,
        purchaseRequest: response.purchaseRequest
          ? mapPurchaseRequest(response.purchaseRequest)
          : null,
        duplicatePurchaseRequestPrevented: response.duplicatePurchaseRequestPrevented,
        jobDetail: mapJobDetail(response.jobDetail),
      } satisfies SubmitVisitReportResult;
    },
  },

  inventory: {
    async listInventoryParts(category?: ApplianceCategory, options?: QueryOptions) {
      return apiClient.get<InventoryPart[]>('/api/inventory', {
        ...requestOptions(options),
        query: { category },
      });
    },
  },

  approvals: {
    async listPurchaseRequests(options) {
      const requests = await apiClient.get<BackendPurchaseRequest[]>(
        '/api/approvals',
        requestOptions(options),
      );
      return requests.map(mapPurchaseRequest);
    },

    async decidePurchaseRequest(requestId, input: DecidePurchaseRequestInput, options) {
      const response = await apiClient.post<BackendDecisionResponse>(
        `/api/approvals/${encodeURIComponent(requestId)}/decision`,
        {
          managerId: input.actor.id,
          managerName: input.actor.name,
          decision: input.decision,
          note: input.note,
        },
        {
          ...requestOptions(options),
          headers: { 'X-Demo-Role': input.actor.role },
        },
      );
      return {
        purchaseRequest: mapPurchaseRequest(response.purchaseRequest),
        jobDetail: mapJobDetail(response.jobDetail),
      } satisfies DecidePurchaseRequestResult;
    },
  },

  slaAlerts: {
    async listSlaAlerts(options): Promise<SlaAlert[]> {
      throwIfAborted(options?.signal);
      return [];
    },
  },

  dashboard: {
    async getManagerSummary(options): Promise<ManagerDashboardSummary> {
      return apiClient.get<ManagerDashboardSummary>(
        '/api/dashboard/summary',
        requestOptions(options),
      );
    },
  },

  revisits: {
    async getAvailableSlots() {
      const eligibility: RevisitEligibility = {
        eligible: false,
        code: 'BACKEND_UNAVAILABLE',
        reason: 'Revisit scheduling is not available in persisted backend mode yet.',
      };
      return { eligibility, slots: [] };
    },

    async scheduleRevisit() {
      throw new ApiError(
        'Revisit scheduling is not available in persisted backend mode yet.',
        501,
        'REVISIT_SCHEDULING_UNAVAILABLE',
      );
    },
  },
};