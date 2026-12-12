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
 * Ensures only future slots are returned.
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

  const now = new Date();
  const templates: SyntheticSlotTemplate[] = [];

  // Generate slots for today and the next 3 days
  for (let i = 0; i < 4; i++) {
    const date = new Date();
    date.setDate(now.getDate() + i);

    const year = date.getFullYear();
    const month = date.getMonth();
    const day = date.getDate();

    const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const dateLabel = `${days[date.getDay()]}, ${day} ${months[month]}`;

    const daySlots = [
      { suffix: 'AM1', timeWindow: '10:00 AM – 12:00 PM', h: 10, m: 0, durationH: 2 },
      { suffix: 'PM1', timeWindow: '02:00 PM – 04:00 PM', h: 14, m: 0, durationH: 2 },
      { suffix: 'PM2', timeWindow: '04:30 PM – 06:30 PM', h: 16, m: 30, durationH: 2 },
    ];

    for (const slot of daySlots) {
      // Create date objects for comparison (local time of the browser/env)
      const startDt = new Date(year, month, day, slot.h, slot.m);
      const endDt = new Date(startDt.getTime() + slot.durationH * 60 * 60 * 1000);

      if (startDt > now) {
        const isDefaultAvailable = slot.suffix !== 'PM1';
        
        // Manual ISO string with IST offset for consistency with backend
        const toIstIso = (d: Date) => {
          // IST is UTC+5:30. Since we created startDt in local time, 
          // we should represent it as IST if we want to match backend exactly.
          // For the demo, we can just use the local time ISO but with the +05:30 suffix 
          // if we assume the demo runs in IST.
          const pad = (n: number) => String(n).padStart(2, '0');
          return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}+05:30`;
        };

        templates.push({
          id: `SLOT-${dateStr}-${slot.suffix}`,
          dateLabel,
          timeWindow: slot.timeWindow,
          startIso: toIstIso(startDt),
          endIso: toIstIso(endDt),
          defaultAvailable: isDefaultAvailable,
          defaultUnavailableReason: isDefaultAvailable ? undefined : 'Technician route occupied (synthetic schedule)',
        });
      }
    }
  }

  return templates.map((template) => {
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
