import type {
  ApplianceCategory,
  CreateVisitReportInput,
  DecidePurchaseRequestInput,
  DecidePurchaseRequestResult,
  InventoryPart,
  ManagerDashboardSummary,
  PurchaseRequest,
  RevisitEligibility,
  RevisitSlot,
  ScheduleRevisitInput,
  ScheduleRevisitResult,
  ServiceJob,
  ServiceJobDetail,
  SlaAlert,
  SparePartCatalogItem,
  SubmitVisitReportResult,
} from '@/src/types/domain';

export interface QueryOptions {
  signal?: AbortSignal;
}

export interface JobsServiceContract {
  listTechnicianJobs(technicianId: string, options?: QueryOptions): Promise<ServiceJob[]>;
  listAllJobs(options?: QueryOptions): Promise<ServiceJob[]>;
  getJobDetail(jobId: string, options?: QueryOptions): Promise<ServiceJobDetail>;
  listSpareParts(
    category?: ApplianceCategory,
    options?: QueryOptions,
  ): Promise<SparePartCatalogItem[]>;
  submitVisitReport(
    jobId: string,
    input: CreateVisitReportInput,
    options?: QueryOptions,
  ): Promise<SubmitVisitReportResult>;
}

export interface InventoryServiceContract {
  listInventoryParts(
    category?: ApplianceCategory,
    options?: QueryOptions,
  ): Promise<InventoryPart[]>;
}

export interface ApprovalsServiceContract {
  listPurchaseRequests(options?: QueryOptions): Promise<PurchaseRequest[]>;
  decidePurchaseRequest(
    requestId: string,
    input: DecidePurchaseRequestInput,
    options?: QueryOptions,
  ): Promise<DecidePurchaseRequestResult>;
}

export interface RevisitAvailabilityResponse {
  eligibility: RevisitEligibility;
  slots: RevisitSlot[];
}

export interface RevisitServiceContract {
  getAvailableSlots(jobId: string, options?: QueryOptions): Promise<RevisitAvailabilityResponse>;
  scheduleRevisit(
    jobId: string,
    input: ScheduleRevisitInput,
    options?: QueryOptions,
  ): Promise<ScheduleRevisitResult>;
}

export interface SlaAlertsServiceContract {
  listSlaAlerts(options?: QueryOptions): Promise<SlaAlert[]>;
}

export interface DashboardServiceContract {
  getManagerSummary(options?: QueryOptions): Promise<ManagerDashboardSummary>;
}

export interface FixFlowDataServices {
  jobs: JobsServiceContract;
  inventory: InventoryServiceContract;
  approvals: ApprovalsServiceContract;
  revisits: RevisitServiceContract;
  slaAlerts: SlaAlertsServiceContract;
  dashboard: DashboardServiceContract;
}
