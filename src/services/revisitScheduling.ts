import { ApiError } from '@/src/services/apiClient';
import type {
  InventoryCheckSummary,
  PurchaseRequest,
  RevisitEligibility,
  RevisitSchedule,
  RevisitSlot,
  ScheduleRevisitInput,
  ServiceJob,
} from '@/src/types/domain';

interface SyntheticSlotTemplate {
  id: string;
  dateLabel: string;
  timeWindow: string;
  startIso: string;
  endIso: string;
  defaultAvailable: boolean;
  defaultUnavailableReason?: string;
}

/**
 * Deterministic synthetic availability schedule for prototype demonstration.
 * Does not integrate with Google Calendar or any external booking system.
 */
const SYNTHETIC_SLOT_TEMPLATES: readonly SyntheticSlotTemplate[] = [
  {
    id: 'SLOT-2026-12-07-AM1',
    dateLabel: 'Mon, 7 Dec',
    timeWindow: '10:00 AM – 12:00 PM',
    startIso: '2026-12-07T10:00:00+05:30',
    endIso: '2026-12-07T12:00:00+05:30',
    defaultAvailable: true,
  },
  {
    id: 'SLOT-2026-12-07-PM1',
    dateLabel: 'Mon, 7 Dec',
    timeWindow: '02:00 PM – 04:00 PM',
    startIso: '2026-12-07T14:00:00+05:30',
    endIso: '2026-12-07T16:00:00+05:30',
    defaultAvailable: false,
    defaultUnavailableReason: 'Technician route occupied (synthetic schedule)',
  },
  {
    id: 'SLOT-2026-12-07-PM2',
    dateLabel: 'Mon, 7 Dec',
    timeWindow: '04:30 PM – 06:30 PM',
    startIso: '2026-12-07T16:30:00+05:30',
    endIso: '2026-12-07T18:30:00+05:30',
    defaultAvailable: true,
  },
  {
    id: 'SLOT-2026-12-08-AM1',
    dateLabel: 'Tue, 8 Dec',
    timeWindow: '09:30 AM – 11:30 AM',
    startIso: '2026-12-08T09:30:00+05:30',
    endIso: '2026-12-08T11:30:00+05:30',
    defaultAvailable: true,
  },
  {
    id: 'SLOT-2026-12-08-PM1',
    dateLabel: 'Tue, 8 Dec',
    timeWindow: '02:00 PM – 04:00 PM',
    startIso: '2026-12-08T14:00:00+05:30',
    endIso: '2026-12-08T16:00:00+05:30',
    defaultAvailable: true,
  },
];

/**
 * Evaluates deterministic revisit scheduling rules for a service job:
 * 1. Duplicate confirmed revisits on an active job are blocked.
 * 2. Completed jobs cannot schedule revisits.
 * 3. Any PENDING_APPROVAL purchase request blocks scheduling until manager approval.
 * 4. If parts are available in stock (shortage === 0), scheduling proceeds without purchase approval.
 * 5. If parts were unavailable, the latest purchase request must be APPROVED (REJECTED blocks scheduling).
 */
export function evaluateRevisitEligibility(params: {
  job: ServiceJob;
  latestInventoryCheck: InventoryCheckSummary | null;
  purchaseRequests: readonly PurchaseRequest[];
  existingRevisit: RevisitSchedule | null;
}): RevisitEligibility {
  const { job, latestInventoryCheck, purchaseRequests, existingRevisit } = params;

  if (existingRevisit?.status === 'CONFIRMED' || job.status === 'REVISIT_SCHEDULED') {
    return {
      eligible: false,
      code: 'ALREADY_SCHEDULED',
      reason: `A confirmed revisit (${existingRevisit?.id ?? 'existing'}) is already scheduled for ${job.id}.`,
    };
  }

  if (job.status === 'COMPLETED') {
    return {
      eligible: false,
      code: 'JOB_COMPLETED',
      reason: 'This service job is already completed and does not require a revisit.',
    };
  }

  const pendingRequest = purchaseRequests.find((pr) => pr.status === 'PENDING_APPROVAL');
  if (pendingRequest) {
    return {
      eligible: false,
      code: 'PENDING_APPROVAL_BLOCKED',
      reason: `Manager approval is required on pending purchase request ${pendingRequest.id} before scheduling a revisit.`,
      linkedPurchaseRequestId: pendingRequest.id,
    };
  }

  const latestRequest = purchaseRequests[0] ?? null;

  // If latest inventory check confirmed full stock availability (zero shortage) and is not older than a rejected PR
  if (latestInventoryCheck && latestInventoryCheck.shortageQuantity === 0) {
    const checkLinkedToNewerVisit =
      !latestRequest ||
      !latestRequest.visitReportId ||
      latestRequest.visitReportId !== latestInventoryCheck.visitReportId;

    if (checkLinkedToNewerVisit || latestRequest?.status === 'APPROVED') {
      return {
        eligible: true,
        code: 'ELIGIBLE_STOCK_AVAILABLE',
        reason: `Required spare part (${latestInventoryCheck.partId}) is available in depot stock. Revisit can be scheduled without purchase approval.`,
      };
    }
  }

  if (latestRequest) {
    if (latestRequest.status === 'APPROVED') {
      return {
        eligible: true,
        code: 'ELIGIBLE_PART_APPROVED',
        reason: `Purchase request ${latestRequest.id} is approved by ${latestRequest.decidedByManagerName ?? 'Service Manager'}. Select a synthetic slot to schedule the revisit.`,
        linkedPurchaseRequestId: latestRequest.id,
      };
    }

    if (latestRequest.status === 'REJECTED') {
      return {
        eligible: false,
        code: 'REJECTED_PURCHASE_BLOCKED',
        reason: `Purchase request ${latestRequest.id} was rejected. Revisit scheduling is blocked against rejected purchase requests.`,
        linkedPurchaseRequestId: latestRequest.id,
      };
    }
  }

  return {
    eligible: false,
    code: 'INCOMPLETE_VISIT_REQUIRED',
    reason:
      'Submit an incomplete visit report with an in-stock spare part or obtain manager purchase approval before scheduling a revisit.',
  };
}

/**
 * Generates synthetic revisit availability slots for the job's technician,
 * marking slots already booked in the session mock store as unavailable.
 */
export function generateSyntheticRevisitSlots(params: {
  job: ServiceJob;
  existingRevisits: readonly RevisitSchedule[];
}): RevisitSlot[] {
  const { job, existingRevisits } = params;
  const bookedSlotIds = new Set(
    existingRevisits
      .filter(
        (revisit) =>
          revisit.status === 'CONFIRMED' &&
          revisit.technicianId === job.assignedTechnician.id &&
          Boolean(revisit.slotId),
      )
      .map((revisit) => revisit.slotId as string),
  );

  return SYNTHETIC_SLOT_TEMPLATES.map((template) => {
    const alreadyBooked = bookedSlotIds.has(template.id);
    const available = template.defaultAvailable && !alreadyBooked;

    return {
      id: template.id,
      dateLabel: template.dateLabel,
      timeWindow: template.timeWindow,
      windowLabel: `${template.dateLabel} · ${template.timeWindow}`,
      startIso: template.startIso,
      endIso: template.endIso,
      available,
      unavailableReason: alreadyBooked
        ? `Booked for another ${job.assignedTechnician.name} revisit`
        : template.defaultUnavailableReason,
    };
  });
}

/**
 * Validates revisit scheduling input, eligibility, and selected slot availability.
 */
export function assertValidRevisitScheduleRequest(params: {
  eligibility: RevisitEligibility;
  slots: readonly RevisitSlot[];
  input: ScheduleRevisitInput;
}): RevisitSlot {
  const { eligibility, slots, input } = params;

  if (!input.technicianId.trim() || !input.technicianName.trim()) {
    throw new ApiError(
      'Technician identity is required to confirm a revisit.',
      422,
      'VALIDATION_ERROR',
    );
  }

  if (!eligibility.eligible) {
    throw new ApiError(eligibility.reason, 409, eligibility.code);
  }

  const normalizedSlotId = input.slotId.trim();
  if (!normalizedSlotId) {
    throw new ApiError('Select an available revisit slot.', 422, 'INVALID_REVISIT_SLOT');
  }

  const selectedSlot = slots.find((slot) => slot.id === normalizedSlotId);
  if (!selectedSlot) {
    throw new ApiError(
      `Revisit slot "${normalizedSlotId}" does not exist in the synthetic schedule.`,
      422,
      'INVALID_REVISIT_SLOT',
    );
  }

  if (!selectedSlot.available) {
    throw new ApiError(
      selectedSlot.unavailableReason ??
        `Revisit slot "${selectedSlot.windowLabel}" is no longer available.`,
      409,
      'SLOT_UNAVAILABLE',
    );
  }

  return selectedSlot;
}
