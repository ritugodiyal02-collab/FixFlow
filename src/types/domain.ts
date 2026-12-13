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

export type VisitOutcome =
  | 'COMPLETED'
  | 'INCOMPLETE'
  | 'FURTHER_DIAGNOSIS_REQUIRED';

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
  phone: string;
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
  hasApprovedParts: boolean;
  confirmedRevisitWindow?: string;
  hasOpenSlaAlert: boolean;
}

export interface InventorySupplier {
  id: string;
  name: string;
  contactPhone: string;
  leadTimeDays: number;
  quotePrefix: string;
}

export interface InventoryPart {
  id: string;
  sku: string;
  name: string;
  category: ApplianceCategory;
  compatibleBrands: string[];
  compatibleModels: string[];
  availableQuantity: number;
  minStockThreshold: number;
  unitPriceInr: number;
  warehouseLocation: string;
  supplier: InventorySupplier;
}

export type SparePartCatalogItem = InventoryPart;

export interface VisitReport {
  id: string;
  jobId: string;
  technicianId: string;
  technicianName: string;
  visitDateTimeIso: string;
  /** Technician-editable visit window. */
  visitStartIso?: string;
  visitEndIso?: string;
  customerComplaint?: string;
  partsUsed?: string[];
  pendingActions?: string[];
  /** Server-generated and immutable; never accepted from the client. */
  submittedAtIso?: string;
  outcome: VisitOutcome;
  workPerformed: string;
  observations: string;
  diagnosis: string;
  incompleteReason?: string;
  requiredPartSku?: string;
  requiredPartName?: string;
  requiredQuantity?: number;
  additionalNotes?: string;
  recordedAtIso: string;
  sourceChannel: AuditActorChannel;
}

export interface CreateVisitReportInput {
  technicianId: string;
  technicianName: string;
  visitDateTimeIso: string;
  visitStartIso?: string;
  visitEndIso?: string;
  customerComplaint?: string;
  partsUsed?: string[];
  pendingActions?: string[];
  workPerformed: string;
  observations: string;
  diagnosis: string;
  outcome: VisitOutcome;
  incompleteReason?: string;
  requiredPartSku?: string;
  requiredPartName?: string;
  requiredQuantity?: number | null;
  additionalNotes?: string;
}

export type VisitReportFieldErrors = Partial<
  Record<
    | 'visitDateTimeIso'
    | 'visitStartIso'
    | 'visitEndIso'
    | 'partsUsed'
    | 'pendingActions'
    | 'workPerformed'
    | 'observations'
    | 'diagnosis'
    | 'outcome'
    | 'incompleteReason'
    | 'requiredPartName'
    | 'requiredQuantity',
    string
  >
>;

export interface InventoryCheckSummary {
  partId: string;
  partSku: string;
  partName: string;
  compatibleModel: string;
  compatibilityVerified: boolean;
  availability: StockAvailability;
  requiredQuantity: number;
  availableQuantity: number;
  shortageQuantity: number;
  quantityOnHand: number;
  minStockThreshold: number;
  warehouseLocation: string;
  visitReportId?: string;
  checkedAtIso: string;
}

export interface SupplierQuote {
  supplierId?: string;
  supplierName: string;
  supplierContact?: string;
  unitPriceInr: number;
  estimatedLeadTimeDays: number;
  quoteReference: string;
}

export interface PurchaseRequest {
  id: string;
  jobId: string;
  visitReportId?: string;
  jobTitle: string;
  applianceSummary: string;
  requestedByTechnicianId: string;
  requestedByTechnicianName: string;
  partId: string;
  partSku: string;
  partName: string;
  requiredQuantity: number;
  availableQuantity: number;
  shortageQuantity: number;
  /** Purchase order quantity equals the shortage quantity to procure. */
  quantity: number;
  compatibilityVerified: boolean;
  compatibleModels: string[];
  quote: SupplierQuote;
  totalAmountInr: number;
  status: PurchaseRequestStatus;
  requestedAtIso: string;
  decidedByManagerId?: string;
  decidedByManagerName?: string;
  decidedAtIso?: string;
  decisionNote?: string;
}

export type PurchaseDecisionAction = 'APPROVE' | 'REJECT';

export interface PurchaseDecisionActor {
  id: string;
  name: string;
  role: UserRole;
}

export interface DecidePurchaseRequestInput {
  decision: PurchaseDecisionAction;
  actor: PurchaseDecisionActor;
  note?: string;
}

export interface DecidePurchaseRequestResult {
  purchaseRequest: PurchaseRequest;
  jobDetail: ServiceJobDetail;
}

export interface SubmitVisitReportResult {
  visitReport: VisitReport;
  inventoryCheck: InventoryCheckSummary | null;
  purchaseRequest: PurchaseRequest | null;
  duplicatePurchaseRequestPrevented: boolean;
  jobDetail: ServiceJobDetail;
}

export type CustomerConfirmationStatus = 'SYNTHETIC_CONFIRMED' | 'PENDING';

export interface RevisitSlot {
  id: string;
  dateLabel: string;
  timeWindow: string;
  windowLabel: string;
  startIso: string;
  endIso: string;
  available: boolean;
  unavailableReason?: string;
}

export type RevisitEligibilityCode =
  | 'ELIGIBLE_PART_APPROVED'
  | 'ELIGIBLE_STOCK_AVAILABLE'
  | 'ALREADY_SCHEDULED'
  | 'JOB_COMPLETED'
  | 'PENDING_APPROVAL_BLOCKED'
  | 'REJECTED_PURCHASE_BLOCKED'
  | 'INCOMPLETE_VISIT_REQUIRED'
  | 'BACKEND_UNAVAILABLE';

export interface RevisitEligibility {
  eligible: boolean;
  code: RevisitEligibilityCode;
  reason: string;
  linkedPurchaseRequestId?: string;
}

export interface RevisitSchedule {
  id: string;
  jobId: string;
  slotId?: string;
  dateLabel: string;
  timeWindow: string;
  proposedWindow: string;
  technicianId: string;
  technicianName: string;
  status: RevisitStatus;
  technicianConfirmed: boolean;
  customerConfirmed: boolean;
  customerConfirmationStatus: CustomerConfirmationStatus;
  linkedPurchaseRequestId?: string;
  scheduledAtIso: string;
  updatedAtIso: string;
  notes?: string;
}

export interface ScheduleRevisitInput {
  slotId: string;
  technicianId: string;
  technicianName: string;
  notes?: string;
}

export interface ScheduleRevisitResult {
  revisit: RevisitSchedule;
  jobDetail: ServiceJobDetail;
}

export interface AuditLogEntry {
  id: string;
  jobId: string;
  visitReportId?: string;
  purchaseRequestId?: string;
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
