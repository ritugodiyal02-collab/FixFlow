import type {
  ApplianceCategory,
  CreateVisitReportInput,
  ManagerDashboardSummary,
  PurchaseRequest,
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

export interface ApprovalsServiceContract {
  listPurchaseRequests(options?: QueryOptions): Promise<PurchaseRequest[]>;
}

export interface SlaAlertsServiceContract {
  listSlaAlerts(options?: QueryOptions): Promise<SlaAlert[]>;
}

export interface DashboardServiceContract {
  getManagerSummary(options?: QueryOptions): Promise<ManagerDashboardSummary>;
}

export interface FixFlowDataServices {
  jobs: JobsServiceContract;
  approvals: ApprovalsServiceContract;
  slaAlerts: SlaAlertsServiceContract;
  dashboard: DashboardServiceContract;
}
