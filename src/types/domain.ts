export type UserRole = 'technician' | 'manager';

export type ApplianceCategory = 'AC' | 'REFRIGERATOR';

export type JobPriority = 'STANDARD' | 'HIGH' | 'URGENT';

export type JobStatus =
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'INCOMPLETE_PART_REQUIRED'
  | 'AWAITING_APPROVAL'
  | 'REVISIT_SCHEDULED'
  | 'COMPLETED';

export type VisitOutcome = 'COMPLETED' | 'INCOMPLETE' | 'CUSTOMER_UNAVAILABLE';

export type StockAvailability = 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK' | 'INCOMPATIBLE';

export type PurchaseRequestStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';

export type RevisitStatus = 'PROPOSED' | 'CONFIRMED' | 'CONFLICT' | 'COMPLETED';

export type AuditActorChannel = 'VOICE_AGENT' | 'MANAGER_UI' | 'TECHNICIAN_UI' | 'SYSTEM';

export type AuditOutcome = 'SUCCESS' | 'VALIDATION_ERROR' | 'DENIED' | 'FAILED';

export type SlaSeverity = 'WARNING' | 'CRITICAL';

export type SlaAlertStatus = 'OPEN' | 'RESOLVED';

export interface CustomerSummary {
  id: string;
  name: string;
  locality: string;
  city: string;
  addressLine: string;
  preferredWindow: string;
}

export interface ApplianceSpec {
  category: ApplianceCategory;
  brand: string;
  modelNumber: string;
  capacityLabel: string;
  warrantyStatus: 'IN_WARRANTY' | 'OUT_OF_WARRANTY';
}

export interface TechnicianSummary {
  id: string;
  name: string;
  zone: string;
  languages: string[];
}

export interface ServiceJob {
  id: string;
  title: string;
  reportedIssue: string;
  status: JobStatus;
  priority: JobPriority;
  appliance: ApplianceSpec;
  customer: CustomerSummary;
  assignedTechnician: TechnicianSummary;
  scheduledSlot: string;
  slaDeadlineIso: string;
  updatedAtIso: string;
  pendingPurchaseRequestId?: string;
  hasOpenSlaAlert: boolean;
}

export interface VisitReport {
  id: string;
  jobId: string;
  technicianId: string;
  outcome: VisitOutcome;
  workPerformed: string;
  diagnosis: string;
  requiredPartSku?: string;
  requiredPartName?: string;
  requiredQuantity?: number;
  recordedAtIso: string;
  sourceChannel: AuditActorChannel;
}

export interface InventoryCheckSummary {
  partSku: string;
  partName: string;
  compatibleModel: string;
  availability: StockAvailability;
  quantityOnHand: number;
  warehouseLocation: string;
  checkedAtIso: string;
}

export interface SupplierQuote {
  supplierName: string;
  unitPriceInr: number;
  estimatedLeadTimeDays: number;
  quoteReference: string;
}

export interface PurchaseRequest {
  id: string;
  jobId: string;
  jobTitle: string;
  applianceSummary: string;
  requestedByTechnicianId: string;
  requestedByTechnicianName: string;
  partSku: string;
  partName: string;
  quantity: number;
  compatibilityVerified: boolean;
  quote: SupplierQuote;
  totalAmountInr: number;
  status: PurchaseRequestStatus;
  requestedAtIso: string;
  decidedByManagerName?: string;
  decidedAtIso?: string;
  decisionNote?: string;
}

export interface RevisitSchedule {
  id: string;
  jobId: string;
  status: RevisitStatus;
  proposedWindow: string;
  technicianConfirmed: boolean;
  customerConfirmed: boolean;
  updatedAtIso: string;
  notes?: string;
}

export interface AuditLogEntry {
  id: string;
  jobId: string;
  timestampIso: string;
  actorName: string;
  actorRole: UserRole | 'system';
  channel: AuditActorChannel;
  action: string;
  outcome: AuditOutcome;
  summary: string;
}

export interface SlaAlert {
  id: string;
  jobId: string;
  jobTitle: string;
  customerLocality: string;
  technicianName: string;
  severity: SlaSeverity;
  status: SlaAlertStatus;
  slaDeadlineIso: string;
  hoursRemaining: number;
  delayReason: string;
  recommendedAction: string;
  createdAtIso: string;
  resolvedAtIso?: string;
  resolvedBy?: string;
}

export interface ServiceJobDetail {
  job: ServiceJob;
  visitReports: VisitReport[];
  latestInventoryCheck: InventoryCheckSummary | null;
  purchaseRequests: PurchaseRequest[];
  revisit: RevisitSchedule | null;
  slaAlerts: SlaAlert[];
  auditTrail: AuditLogEntry[];
}

export interface ManagerDashboardSummary {
  activeJobsCount: number;
  incompleteJobsCount: number;
  pendingApprovalsCount: number;
  openSlaAlertsCount: number;
  revisitsScheduledCount: number;
  pendingApprovalValueInr: number;
}
