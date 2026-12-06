import { ApiError } from '@/src/services/apiClient';
import type {
  DecidePurchaseRequestInput,
  InventoryCheckSummary,
  InventoryPart,
  JobStatus,
  PurchaseRequest,
  ServiceJob,
  StockAvailability,
  SupplierQuote,
  VisitOutcome,
} from '@/src/types/domain';

export interface InventoryEvaluationResult {
  matchedPart: InventoryPart | null;
  check: InventoryCheckSummary;
  hasShortage: boolean;
  quote: SupplierQuote;
  compatibleModels: string[];
}

const FALLBACK_CUSTOM_PART_PRICE_INR = 2850;
const FALLBACK_WAREHOUSE_LOCATION = 'Bengaluru Central Depot';

function normalizeToken(value: string): string {
  return value.trim().toLowerCase();
}

export function findInventoryPart(
  inventory: readonly InventoryPart[],
  partSku?: string,
  partName?: string,
): InventoryPart | null {
  const normalizedSku = partSku ? normalizeToken(partSku) : '';
  if (normalizedSku) {
    const bySku = inventory.find(
      (item) => normalizeToken(item.id) === normalizedSku || normalizeToken(item.sku) === normalizedSku,
    );
    if (bySku) {
      return bySku;
    }
  }

  const normalizedName = partName ? normalizeToken(partName) : '';
  if (normalizedName) {
    const byName = inventory.find((item) => normalizeToken(item.name) === normalizedName);
    if (byName) {
      return byName;
    }
  }

  return null;
}

export function isPartCompatibleWithJob(part: InventoryPart | null, job: ServiceJob): boolean {
  if (!part) {
    return false;
  }
  if (part.category !== job.appliance.category) {
    return false;
  }

  const jobModel = normalizeToken(job.appliance.modelNumber);
  const modelMatch = part.compatibleModels.some((model) => {
    const candidate = normalizeToken(model);
    return candidate === 'universal' || candidate === jobModel || jobModel.includes(candidate) || candidate.includes(jobModel);
  });
  if (modelMatch) {
    return true;
  }

  const jobBrand = normalizeToken(job.appliance.brand);
  return part.compatibleBrands.some((brand) => {
    const candidate = normalizeToken(brand);
    return candidate === 'universal' || candidate === jobBrand;
  });
}

/**
 * Deterministic inventory check against warehouse stock without mutating inventory levels.
 * Compares available quantity against required quantity and computes exact shortage.
 */
export function evaluateInventoryForVisit(params: {
  inventory: readonly InventoryPart[];
  job: ServiceJob;
  visitReportId: string;
  partSku?: string;
  partName: string;
  requiredQuantity: number;
  checkedAtIso: string;
  quoteSequence: number;
}): InventoryEvaluationResult {
  const {
    inventory,
    job,
    visitReportId,
    partSku,
    partName,
    requiredQuantity,
    checkedAtIso,
    quoteSequence,
  } = params;

  const matchedPart = findInventoryPart(inventory, partSku, partName);
  const availableQuantity = matchedPart ? matchedPart.availableQuantity : 0;
  const shortageQuantity = Math.max(0, requiredQuantity - availableQuantity);
  const hasShortage = shortageQuantity > 0;
  const compatibilityVerified = isPartCompatibleWithJob(matchedPart, job);

  let availability: StockAvailability;
  if (!hasShortage) {
    availability = 'IN_STOCK';
  } else if (availableQuantity > 0) {
    availability = 'LOW_STOCK';
  } else {
    availability = 'OUT_OF_STOCK';
  }

  const resolvedPartId =
    matchedPart?.id ?? (partSku?.trim() || `CUSTOM-${job.appliance.category}-${quoteSequence}`);
  const resolvedPartName = matchedPart?.name ?? partName.trim();

  const check: InventoryCheckSummary = {
    partId: resolvedPartId,
    partSku: matchedPart?.sku ?? resolvedPartId,
    partName: resolvedPartName,
    compatibleModel: job.appliance.modelNumber,
    compatibilityVerified,
    availability,
    requiredQuantity,
    availableQuantity,
    shortageQuantity,
    quantityOnHand: availableQuantity,
    minStockThreshold: matchedPart?.minStockThreshold ?? 1,
    warehouseLocation: matchedPart?.warehouseLocation ?? FALLBACK_WAREHOUSE_LOCATION,
    visitReportId,
    checkedAtIso,
  };

  const quote: SupplierQuote = matchedPart
    ? {
        supplierId: matchedPart.supplier.id,
        supplierName: matchedPart.supplier.name,
        supplierContact: matchedPart.supplier.contactPhone,
        unitPriceInr: matchedPart.unitPriceInr,
        estimatedLeadTimeDays: matchedPart.supplier.leadTimeDays,
        quoteReference: `${matchedPart.supplier.quotePrefix}-${quoteSequence}`,
      }
    : {
        supplierId: 'SUP-GEN-00',
        supplierName: 'Metro Spares Co. (Synthetic)',
        supplierContact: '+91 80 4000 0199 (Synthetic)',
        unitPriceInr: FALLBACK_CUSTOM_PART_PRICE_INR,
        estimatedLeadTimeDays: 2,
        quoteReference: `QT-MSC-${quoteSequence}`,
      };

  return {
    matchedPart,
    check,
    hasShortage,
    quote,
    compatibleModels: matchedPart ? [...matchedPart.compatibleModels] : [],
  };
}

/**
 * Checks whether an open PENDING_APPROVAL purchase request already exists for the same job & part.
 */
export function findDuplicatePendingPurchaseRequest(
  purchaseRequests: readonly PurchaseRequest[],
  jobId: string,
  partIdOrSku: string,
  partName: string,
): PurchaseRequest | null {
  const targetSku = normalizeToken(partIdOrSku);
  const targetName = normalizeToken(partName);

  return (
    purchaseRequests.find((pr) => {
      if (pr.jobId !== jobId || pr.status !== 'PENDING_APPROVAL') {
        return false;
      }
      return (
        normalizeToken(pr.partId) === targetSku ||
        normalizeToken(pr.partSku) === targetSku ||
        normalizeToken(pr.partName) === targetName
      );
    }) ?? null
  );
}

/**
 * Deterministic status mapping combining visit outcome and procurement gating.
 */
export function deriveJobStatusAfterVisit(params: {
  outcome: VisitOutcome;
  hasPendingApprovalForJob: boolean;
}): JobStatus {
  const { outcome, hasPendingApprovalForJob } = params;
  if (outcome === 'COMPLETED') {
    return 'COMPLETED';
  }
  if (outcome === 'FURTHER_DIAGNOSIS_REQUIRED') {
    return 'IN_PROGRESS';
  }
  return hasPendingApprovalForJob ? 'AWAITING_APPROVAL' : 'INCOMPLETE_PART_REQUIRED';
}

/**
 * Deterministic job status update after a manager approves or rejects a purchase request.
 * Does not auto-schedule a revisit (revisit scheduling belongs to a later phase).
 */
export function deriveJobStatusAfterPurchaseDecision(
  currentStatus: JobStatus,
  remainingPendingRequestsForJob: number,
): JobStatus {
  if (currentStatus === 'COMPLETED' || currentStatus === 'REVISIT_SCHEDULED') {
    return currentStatus;
  }
  if (remainingPendingRequestsForJob > 0) {
    return 'AWAITING_APPROVAL';
  }
  return 'INCOMPLETE_PART_REQUIRED';
}

export const MIN_REJECTION_REASON_LENGTH = 3;

export function validateRejectionReason(note?: string): string | null {
  const trimmed = note?.trim() ?? '';
  if (trimmed.length < MIN_REJECTION_REASON_LENGTH) {
    return `Provide a rejection reason (at least ${MIN_REJECTION_REASON_LENGTH} characters) before rejecting a purchase request.`;
  }
  return null;
}

/**
 * Authoritative role, state-transition, and rejection-reason guard for purchase request decisions.
 */
export function assertAuthorisedPurchaseDecision(
  request: PurchaseRequest,
  input: DecidePurchaseRequestInput,
): void {
  if (input.actor.role !== 'manager') {
    throw new ApiError(
      'Only an authorised service manager can approve or reject purchase requests.',
      403,
      'FORBIDDEN',
    );
  }

  if (input.decision !== 'APPROVE' && input.decision !== 'REJECT') {
    throw new ApiError('Decision must be either APPROVE or REJECT.', 422, 'VALIDATION_ERROR');
  }

  if (request.status !== 'PENDING_APPROVAL') {
    throw new ApiError(
      `Purchase request ${request.id} is already ${request.status} and cannot be modified.`,
      409,
      'INVALID_STATE_TRANSITION',
    );
  }

  if (input.decision === 'REJECT') {
    const reasonError = validateRejectionReason(input.note);
    if (reasonError) {
      throw new ApiError(reasonError, 422, 'VALIDATION_ERROR', { note: reasonError });
    }
  }
}
