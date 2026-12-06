import type {
  ManagerDashboardSummary,
  PurchaseRequest,
  ServiceJob,
  ServiceJobDetail,
  SlaAlert,
} from '@/src/types/domain';

export interface QueryOptions {
  signal?: AbortSignal;
}

export interface JobsServiceContract {
  listTechnicianJobs(technicianId: string, options?: QueryOptions): Promise<ServiceJob[]>;
  listAllJobs(options?: QueryOptions): Promise<ServiceJob[]>;
  getJobDetail(jobId: string, options?: QueryOptions): Promise<ServiceJobDetail>;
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
