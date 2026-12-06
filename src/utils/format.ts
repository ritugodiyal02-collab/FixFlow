import type {
  ApplianceCategory,
  AuditOutcome,
  JobPriority,
  JobStatus,
  PurchaseRequestStatus,
  RevisitStatus,
  SlaSeverity,
  StockAvailability,
  VisitOutcome,
} from '@/src/types/domain';

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

const dateTimeFormatter = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

export function formatInr(amount: number): string {
  return inrFormatter.format(amount);
}

export function formatDateTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  return dateTimeFormatter.format(parsed);
}

export function formatCurrentTime(): string {
  return new Date().toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatJobStatus(status: JobStatus): string {
  switch (status) {
    case 'ASSIGNED':
      return 'Assigned';
    case 'IN_PROGRESS':
      return 'In progress';
    case 'INCOMPLETE_PART_REQUIRED':
      return 'Incomplete · Part required';
    case 'AWAITING_APPROVAL':
      return 'Awaiting approval';
    case 'REVISIT_SCHEDULED':
      return 'Revisit scheduled';
    case 'COMPLETED':
      return 'Completed';
  }
}

export function formatVisitOutcome(outcome: VisitOutcome): string {
  switch (outcome) {
    case 'COMPLETED':
      return 'Repair completed';
    case 'INCOMPLETE':
      return 'Repair incomplete';
    case 'FURTHER_DIAGNOSIS_REQUIRED':
      return 'Further diagnosis required';
  }
}

export function formatWarrantyStatus(status: 'IN_WARRANTY' | 'OUT_OF_WARRANTY'): string {
  return status === 'IN_WARRANTY' ? 'In warranty' : 'Out of warranty';
}

export function formatPriority(priority: JobPriority): string {
  switch (priority) {
    case 'URGENT':
      return 'Urgent';
    case 'HIGH':
      return 'High';
    case 'STANDARD':
      return 'Standard';
  }
}

export function formatApplianceCategory(category: ApplianceCategory): string {
  return category === 'AC' ? 'Air Conditioner' : 'Refrigerator';
}

export function formatPurchaseStatus(status: PurchaseRequestStatus): string {
  switch (status) {
    case 'PENDING_APPROVAL':
      return 'Pending approval';
    case 'APPROVED':
      return 'Approved';
    case 'REJECTED':
      return 'Rejected';
  }
}

export function formatRevisitStatus(status: RevisitStatus): string {
  switch (status) {
    case 'PROPOSED':
      return 'Proposed';
    case 'CONFIRMED':
      return 'Confirmed';
    case 'CONFLICT':
      return 'Slot conflict';
    case 'COMPLETED':
      return 'Completed';
  }
}

export function formatStockAvailability(availability: StockAvailability): string {
  switch (availability) {
    case 'IN_STOCK':
      return 'In stock';
    case 'LOW_STOCK':
      return 'Low stock';
    case 'OUT_OF_STOCK':
      return 'Out of stock';
    case 'INCOMPATIBLE':
      return 'Incompatible part';
  }
}

export function formatSlaSeverity(severity: SlaSeverity): string {
  return severity === 'CRITICAL' ? 'Critical SLA risk' : 'SLA warning';
}

export function formatAuditOutcome(outcome: AuditOutcome): string {
  switch (outcome) {
    case 'SUCCESS':
      return 'Recorded';
    case 'VALIDATION_ERROR':
      return 'Validation error';
    case 'DENIED':
      return 'Denied';
    case 'FAILED':
      return 'Failed';
  }
}
