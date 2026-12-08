import type {
  AuditActorChannel,
  AuditLogEntry,
  ServiceJob,
  ServiceJobDetail,
} from '@/src/types/domain';
import type {
  LiveActivityCategory,
  LiveActivityStatus,
  LiveSessionActivity,
  PendingActionConfirmation,
  PendingReport,
  VoiceConnectionState,
} from '@/src/hooks/useGeminiLiveSession';
import { formatInr, formatJobStatus, formatStockAvailability } from '@/src/utils/format';

export type WorkflowStepStatus = 'pending' | 'in_progress' | 'completed' | 'failed';

export interface WorkflowProgressStep {
  id: 'diagnosis' | 'visit_report' | 'inventory_check' | 'procurement' | 'resolution';
  label: string;
  status: WorkflowStepStatus;
  detail: string;
}

export interface AgentActivityRecord {
  id: string;
  category: LiveActivityCategory;
  categoryLabel: string;
  title: string;
  summary: string;
  status: LiveActivityStatus;
  channelLabel: string;
  timestampIso: string;
  isLiveEvent: boolean;
}

export interface GuidedDiagnosisStep {
  id: string;
  stepNumber: number;
  title: string;
  checkInstruction: string;
  expectedNormal: string;
  faultIndicator: string;
  voicePromptEn: string;
  voicePromptHi: string;
}

export interface WorkflowLiveContext {
  connectionState: VoiceConnectionState;
  pendingReport: PendingReport | null;
  pendingAction: PendingActionConfirmation | null;
  errorMessage: string | null;
  checkedDiagnosisCount?: number;
}

const CATEGORY_LABELS: Record<LiveActivityCategory, string> = {
  voice_session: 'Voice session',
  visit_reporting: 'Visit report',
  inventory_check: 'Inventory check',
  purchase_request: 'Purchase request',
  job_status: 'Job status',
};

function formatChannelLabel(channel: AuditActorChannel): string {
  switch (channel) {
    case 'VOICE_AGENT':
      return 'Gemini Live';
    case 'TECHNICIAN_UI':
      return 'Technician UI';
    case 'MANAGER_UI':
      return 'Manager console';
    case 'SYSTEM':
      return 'System';
  }
}

function mapAuditActionToCategory(action: string): LiveActivityCategory {
  const normalized = action.toLowerCase();
  if (normalized.includes('visit')) return 'visit_reporting';
  if (normalized.includes('stock') || normalized.includes('inventory')) return 'inventory_check';
  if (normalized.includes('purchase') || normalized.includes('approve') || normalized.includes('reject')) {
    return 'purchase_request';
  }
  return 'job_status';
}

function mapAuditActionToTitle(entry: AuditLogEntry): string {
  const normalized = entry.action.toLowerCase();
  if (normalized === 'record_visit' || normalized === 'visit_reported') {
    return entry.visitReportId ? `Visit report ${entry.visitReportId} recorded` : 'Visit report recorded';
  }
  if (normalized === 'check_stock') {
    return 'Warehouse inventory checked';
  }
  if (normalized === 'create_purchase_request') {
    return entry.purchaseRequestId
      ? `Purchase request ${entry.purchaseRequestId} created`
      : 'Purchase request created';
  }
  if (normalized === 'approve_purchase_request') {
    return entry.purchaseRequestId
      ? `Purchase request ${entry.purchaseRequestId} approved`
      : 'Purchase request approved';
  }
  if (normalized === 'reject_purchase_request') {
    return entry.purchaseRequestId
      ? `Purchase request ${entry.purchaseRequestId} rejected`
      : 'Purchase request rejected';
  }
  if (normalized === 'schedule_revisit') {
    return 'Revisit slot confirmed';
  }
  if (normalized === 'update_job_status') {
    return 'Job status updated';
  }
  if (normalized === 'get_job') {
    return 'Job context loaded';
  }
  return entry.action.replace(/_/g, ' ');
}

function mapAuditOutcomeToStatus(entry: AuditLogEntry): LiveActivityStatus {
  if (entry.outcome === 'FAILED' || entry.outcome === 'DENIED' || entry.outcome === 'VALIDATION_ERROR') {
    return 'failed';
  }
  if (entry.action.toLowerCase() === 'reject_purchase_request') {
    return 'failed';
  }
  return 'completed';
}

/**
 * Derives deterministic 5-stage field workflow progress from persisted job records
 * and active Gemini Live confirmation/session states.
 */
export function deriveWorkflowSteps(
  detail: ServiceJobDetail,
  live: WorkflowLiveContext,
): WorkflowProgressStep[] {
  const { job, visitReports, latestInventoryCheck, purchaseRequests, revisit } = detail;
  const latestVisit = visitReports[0] ?? null;
  const latestPr = purchaseRequests[0] ?? null;
  const pendingPr = purchaseRequests.find((pr) => pr.status === 'PENDING_APPROVAL') ?? null;
  const approvedPr = purchaseRequests.find((pr) => pr.status === 'APPROVED') ?? null;
  const rejectedPr = !pendingPr && latestPr?.status === 'REJECTED' ? latestPr : null;

  // 1. Inspection & Fault Diagnosis
  let diagnosisStatus: WorkflowStepStatus = 'pending';
  let diagnosisDetail = 'Start Gemini Live or follow guided checks to diagnose the fault.';
  if (latestVisit || job.status === 'COMPLETED' || job.status === 'REVISIT_SCHEDULED') {
    diagnosisStatus = 'completed';
    diagnosisDetail = latestVisit
      ? latestVisit.diagnosis
      : `Completed on ${job.appliance.brand} ${job.appliance.modelNumber}.`;
  } else if (
    job.status === 'IN_PROGRESS' ||
    live.connectionState === 'connected' ||
    live.connectionState === 'connecting' ||
    (live.checkedDiagnosisCount ?? 0) > 0
  ) {
    diagnosisStatus = 'in_progress';
    diagnosisDetail =
      live.connectionState === 'connected'
        ? 'Gemini Live session active for guided troubleshooting.'
        : 'Field inspection in progress.';
  } else if (live.connectionState === 'error' && !latestVisit) {
    diagnosisStatus = 'failed';
    diagnosisDetail = live.errorMessage ?? 'Voice session error — retry or use manual report.';
  }

  // 2. Visit Report
  let visitStatus: WorkflowStepStatus = 'pending';
  let visitDetail = 'No technician visit report persisted yet.';
  if (live.pendingReport) {
    visitStatus = 'in_progress';
    visitDetail = `Draft staged (${live.pendingReport.report.outcome}) — confirm on screen to save.`;
  } else if (latestVisit) {
    visitStatus = 'completed';
    visitDetail = `${latestVisit.id} saved (${latestVisit.outcome.replace(/_/g, ' ').toLowerCase()}).`;
  } else if (live.connectionState === 'connected') {
    visitStatus = 'in_progress';
    visitDetail = 'Describe work performed and observations to draft a visit report.';
  }

  // 3. Warehouse Stock Check
  let inventoryStatus: WorkflowStepStatus = 'pending';
  let inventoryDetail = 'Triggered automatically for incomplete repairs or via voice check_stock.';
  if (latestInventoryCheck) {
    if (!latestInventoryCheck.compatibilityVerified) {
      inventoryStatus = 'failed';
      inventoryDetail = `${latestInventoryCheck.partSku} failed appliance compatibility check.`;
    } else {
      inventoryStatus = 'completed';
      inventoryDetail = `${latestInventoryCheck.partSku}: ${formatStockAvailability(latestInventoryCheck.availability)} (${latestInventoryCheck.availableQuantity} avail / ${latestInventoryCheck.requiredQuantity} req).`;
    }
  } else if (latestVisit?.outcome === 'COMPLETED') {
    inventoryStatus = 'completed';
    inventoryDetail = 'Completed on first visit — no replacement parts required.';
  } else if (live.pendingReport?.report.requiredPartName) {
    inventoryStatus = 'in_progress';
    inventoryDetail = `Will check stock for ${live.pendingReport.report.requiredPartName} upon confirmation.`;
  }

  // 4. Manager Purchase Approval
  let procurementStatus: WorkflowStepStatus = 'pending';
  let procurementDetail = 'Required only when compatible depot stock is short.';
  if (pendingPr) {
    procurementStatus = 'in_progress';
    procurementDetail = `${pendingPr.id} (${formatInr(pendingPr.totalAmountInr)}) awaiting service manager decision.`;
  } else if (rejectedPr) {
    procurementStatus = 'failed';
    procurementDetail = `${rejectedPr.id} was rejected${rejectedPr.decisionNote ? `: ${rejectedPr.decisionNote}` : '.'}`;
  } else if (approvedPr) {
    procurementStatus = 'completed';
    procurementDetail = `${approvedPr.id} approved for procurement (${formatInr(approvedPr.totalAmountInr)}).`;
  } else if (
    (latestInventoryCheck && latestInventoryCheck.shortageQuantity === 0) ||
    latestVisit?.outcome === 'COMPLETED'
  ) {
    procurementStatus = 'completed';
    procurementDetail = 'No purchase request required.';
  }

  // 5. Revisit / Job Completion
  let resolutionStatus: WorkflowStepStatus = 'pending';
  let resolutionDetail = `Current status: ${formatJobStatus(job.status)}.`;
  if (job.status === 'COMPLETED') {
    resolutionStatus = 'completed';
    resolutionDetail = 'Service job verified and marked completed.';
  } else if (revisit?.status === 'CONFIRMED' || job.status === 'REVISIT_SCHEDULED') {
    resolutionStatus = 'completed';
    resolutionDetail = revisit
      ? `Revisit ${revisit.id} confirmed for ${revisit.proposedWindow}.`
      : 'Follow-up revisit scheduled.';
  } else if (live.pendingAction) {
    resolutionStatus = 'in_progress';
    resolutionDetail = 'Job completion staged — confirm on screen to finalize.';
  } else if (rejectedPr) {
    resolutionStatus = 'failed';
    resolutionDetail = 'Revisit blocked while latest purchase request is rejected.';
  } else if (
    approvedPr ||
    (latestInventoryCheck && latestInventoryCheck.shortageQuantity === 0 && latestVisit)
  ) {
    resolutionStatus = 'in_progress';
    resolutionDetail = 'Parts cleared — ready to schedule revisit or complete repair.';
  }

  return [
    {
      id: 'diagnosis',
      label: 'Fault diagnosis',
      status: diagnosisStatus,
      detail: diagnosisDetail,
    },
    {
      id: 'visit_report',
      label: 'Visit report',
      status: visitStatus,
      detail: visitDetail,
    },
    {
      id: 'inventory_check',
      label: 'Inventory check',
      status: inventoryStatus,
      detail: inventoryDetail,
    },
    {
      id: 'procurement',
      label: 'Purchase approval',
      status: procurementStatus,
      detail: procurementDetail,
    },
    {
      id: 'resolution',
      label: 'Revisit / closure',
      status: resolutionStatus,
      detail: resolutionDetail,
    },
  ];
}

/**
 * Merges real-time WebSocket session events with persisted job audit/workflow records
 * so technicians see both live voice actions and persisted backend activity.
 */
export function buildAgentActivityFeed(
  detail: ServiceJobDetail,
  liveEvents: readonly LiveSessionActivity[],
): AgentActivityRecord[] {
  const liveMapped: AgentActivityRecord[] = liveEvents.map((event) => ({
    id: event.id,
    category: event.category,
    categoryLabel: CATEGORY_LABELS[event.category],
    title: event.title,
    summary: event.summary,
    status: event.status,
    channelLabel: 'Gemini Live',
    timestampIso: event.timestampIso,
    isLiveEvent: true,
  }));

  const auditMapped: AgentActivityRecord[] = detail.auditTrail.map((entry) => {
    const category = mapAuditActionToCategory(entry.action);
    return {
      id: entry.id,
      category,
      categoryLabel: CATEGORY_LABELS[category],
      title: mapAuditActionToTitle(entry),
      summary: entry.summary,
      status: mapAuditOutcomeToStatus(entry),
      channelLabel: formatChannelLabel(entry.channel),
      timestampIso: entry.timestampIso,
      isLiveEvent: false,
    };
  });

  // Ensure pending purchase requests surface clearly even if audit log wasn't populated in fixtures
  const existingPrIds = new Set(detail.auditTrail.map((a) => a.purchaseRequestId).filter(Boolean));
  const synthesizedPrItems: AgentActivityRecord[] = detail.purchaseRequests
    .filter((pr) => pr.status === 'PENDING_APPROVAL' && !existingPrIds.has(pr.id))
    .map((pr) => ({
      id: `pr-state-${pr.id}`,
      category: 'purchase_request',
      categoryLabel: CATEGORY_LABELS.purchase_request,
      title: `Purchase request ${pr.id} pending approval`,
      summary: `${pr.partName} (shortage ${pr.shortageQuantity}, ${formatInr(pr.totalAmountInr)}) awaiting manager decision.`,
      status: 'in_progress',
      channelLabel: 'System',
      timestampIso: pr.requestedAtIso,
      isLiveEvent: false,
    }));

  return [...liveMapped, ...synthesizedPrItems, ...auditMapped]
    .sort((a, b) => Date.parse(b.timestampIso) - Date.parse(a.timestampIso))
    .slice(0, 14);
}

/**
 * Generates domain-authentic guided fault diagnosis steps tailored to the appliance
 * category, model, and reported complaint so technicians can walk through checks while talking to Gemini Live.
 */
export function buildGuidedDiagnosisPlan(job: ServiceJob): GuidedDiagnosisStep[] {
  const issueText = `${job.title} ${job.reportedIssue}`.toLowerCase();
  const applianceLabel = `${job.appliance.brand} ${job.appliance.modelNumber}`;

  if (job.appliance.category === 'REFRIGERATOR') {
    const isCompressorSuspected =
      issueText.includes('compressor') ||
      issueText.includes('start') ||
      issueText.includes('current') ||
      issueText.includes('hum');

    if (isCompressorSuspected) {
      return [
        {
          id: 'rf-power-relay',
          stepNumber: 1,
          title: 'Verify mains voltage & inverter / start relay',
          checkInstruction: `Confirm 220–240V AC supply at socket and inspect rear inverter PCB / PTC start relay on ${applianceLabel}.`,
          expectedNormal: 'Stable voltage and clean relay continuity with no burnt terminals.',
          faultIndicator: 'Repeated relay click, tripped overload, or burnt inverter driver board.',
          voicePromptEn: 'Mains supply is 230V and start relay clicks repeatedly while trying to start the compressor.',
          voicePromptHi: 'Power supply 230V theek hai, lekin relay baar-baar click kar raha hai aur compressor start nahi ho raha.',
        },
        {
          id: 'rf-compressor-draw',
          stepNumber: 2,
          title: 'Measure compressor start current & winding resistance',
          checkInstruction: 'Clamp ammeter on compressor line and measure winding continuity + insulation to body ground.',
          expectedNormal: 'Normal inverter ramp-up amps; balanced windings with open circuit to body.',
          faultIndicator: 'Locked-rotor high start current, thermal trip, or winding shorted to ground.',
          voicePromptEn: 'Compressor draws high start current and trips thermal overload; winding insulation is faulty.',
          voicePromptHi: 'Compressor high start current le raha hai aur thermal overload trip ho raha hai, compressor fault lag raha hai.',
        },
        {
          id: 'rf-evaporator-airflow',
          stepNumber: 3,
          title: 'Check condenser heat, evaporator fan & frost pattern',
          checkInstruction: 'Inspect condenser coils for warm discharge, verify freezer fan spin, and check defrost sensor.',
          expectedNormal: 'Warm condenser line, smooth fan airflow, light uniform evaporator frost.',
          faultIndicator: 'Cold condenser with running compressor or heavy ice blockage on evaporator.',
          voicePromptEn: 'Condenser stays ambient and evaporator fan runs fine; compressor replacement is required.',
          voicePromptHi: 'Condenser thanda hai aur fan chal raha hai, naya compatible compressor lagana padega.',
        },
        {
          id: 'rf-part-stock',
          stepNumber: 4,
          title: 'Check compatible spare part stock & record visit',
          checkInstruction: `Ask Gemini Live to verify depot stock for ${applianceLabel} and prepare the structured visit report.`,
          expectedNormal: 'Stock checked and visit report staged for on-screen confirmation.',
          faultIndicator: 'Depot shortage triggers a manager-gated purchase request.',
          voicePromptEn: `Check stock for the compatible ${job.appliance.brand} compressor and prepare my incomplete visit report.`,
          voicePromptHi: `Is ${job.appliance.brand} fridge ke compatible compressor ka stock check karo aur incomplete visit report taiyar karo.`,
        },
      ];
    }

    return [
      {
        id: 'rf-temp-seal',
        stepNumber: 1,
        title: 'Inspect door gasket, damper & temperature control',
        checkInstruction: `Verify cabinet temperatures, door gasket seal, and thermostat / control settings on ${applianceLabel}.`,
        expectedNormal: 'Tight gasket seal and responsive temperature control cut-off.',
        faultIndicator: 'Continuous compressor run, freezing produce, or air-damper jam.',
        voicePromptEn: 'Door seal is intact, but the cabinet temperature is out of range despite correct settings.',
        voicePromptHi: 'Door gasket theek hai, lekin setting sahi hone ke baad bhi cooling barabar nahi ho rahi.',
      },
      {
        id: 'rf-defrost-thermostat',
        stepNumber: 2,
        title: 'Test defrost heater, bi-metal sensor & thermostat',
        checkInstruction: 'Check continuity across defrost heater, bi-metal thermal fuse, and mechanical/electronic thermostat.',
        expectedNormal: 'Heater resistance in spec; thermostat opens cleanly at cut-out temperature.',
        faultIndicator: 'Open thermal fuse, stuck thermostat bellows, or out-of-spec thermistor.',
        voicePromptEn: 'Tested thermostat and defrost kit; identified the faulty component and ready to report findings.',
        voicePromptHi: 'Thermostat aur defrost sensor check kar liya hai, faulty part confirm ho gaya hai.',
      },
      {
        id: 'rf-report-close',
        stepNumber: 3,
        title: 'Verify spare availability & log visit report',
        checkInstruction: 'Ask Gemini Live to check depot stock or prepare a completed / incomplete visit report.',
        expectedNormal: 'Structured visit report reviewed and confirmed on screen.',
        faultIndicator: 'Missing part triggers stock check and manager purchase approval.',
        voicePromptEn: 'Prepare the visit report with my observations and diagnosis for confirmation.',
        voicePromptHi: 'Meri observations aur diagnosis ke saath visit report taiyar karo confirmation ke liye.',
      },
    ];
  }

  // AC category guided workflows
  const isPcbFault = issueText.includes('pcb') || issueText.includes('error') || issueText.includes('e6');
  if (isPcbFault) {
    return [
      {
        id: 'ac-comm-voltage',
        stepNumber: 1,
        title: 'Check 230V supply & indoor-outdoor communication line',
        checkInstruction: `Measure L-N supply voltage and DC communication pulse between indoor and outdoor units on ${applianceLabel}.`,
        expectedNormal: '220–240V AC stable; pulsing DC communication signal present.',
        faultIndicator: 'Missing communication pulse or dead outdoor power stage.',
        voicePromptEn: 'Verified 230V supply and inter-unit cable continuity, but outdoor communication signal is missing.',
        voicePromptHi: '230V supply aur communication wire continuity theek hai, lekin outdoor unit se signal nahi aa raha.',
      },
      {
        id: 'ac-pcb-inspect',
        stepNumber: 2,
        title: 'Inspect outdoor inverter PCB & IPM heat sink',
        checkInstruction: 'Isolate breaker, open outdoor top cover, and inspect inverter PCB fuses, capacitors, and IPM module.',
        expectedNormal: 'Intact fuses, no burn marks, healthy LED diagnostic blink.',
        faultIndicator: 'Scorched IPM area, blown board fuse, or shorted bridge rectifier.',
        voicePromptEn: 'Outdoor inverter PCB has visible burn marks near the IPM stage and needs replacement.',
        voicePromptHi: 'Outdoor inverter PCB mein IPM ke paas jalne ka nishaan hai, naya OEM PCB chahiye.',
      },
      {
        id: 'ac-pcb-stock',
        stepNumber: 3,
        title: 'Verify OEM PCB stock & prepare visit report',
        checkInstruction: 'Ask Gemini Live to check compatible PCB stock and draft the visit report for review.',
        expectedNormal: 'Inventory check logged and purchase request raised if out of stock.',
        faultIndicator: 'Shortage routes to manager approval before revisit scheduling.',
        voicePromptEn: 'Check warehouse stock for the compatible outdoor inverter PCB and prepare the incomplete visit report.',
        voicePromptHi: 'Compatible outdoor inverter PCB ka stock check karo aur incomplete visit report banao.',
      },
    ];
  }

  return [
    {
      id: 'ac-supply-airflow',
      stepNumber: 1,
      title: 'Check breaker, voltage & indoor/outdoor airflow',
      checkInstruction: `Inspect filters, indoor blower airflow, outdoor fan rotation, and supply voltage on ${applianceLabel}.`,
      expectedNormal: 'Clean coils, steady fan airflow, normal supply voltage.',
      faultIndicator: 'Breaker trips under load, sluggish fan startup, or vibrating motor shaft.',
      voicePromptEn: 'Indoor unit blows ambient air and the outdoor unit trips shortly after startup.',
      voicePromptHi: 'Indoor unit normal hawa de raha hai aur outdoor unit start hone ke kuch der baad trip ho jata hai.',
    },
    {
      id: 'ac-capacitor-pressure',
      stepNumber: 2,
      title: 'Test run capacitor, fan motor & refrigerant pressure',
      checkInstruction: 'Measure capacitor microfarads, inspect fan bearings, and verify suction line pressure.',
      expectedNormal: 'Capacitor within ±5% rating; balanced suction pressure and cool return line.',
      faultIndicator: 'Weak capacitor, seized fan bearing, or zero compression pressure.',
      voicePromptEn: 'Tested capacitor and pressure; isolated the failed component on the outdoor unit.',
      voicePromptHi: 'Capacitor aur gas pressure check kar liya hai, outdoor unit ka faulty part confirm ho gaya hai.',
    },
    {
      id: 'ac-compressor-windings',
      stepNumber: 3,
      title: 'Measure compressor windings & insulation resistance',
      checkInstruction: 'Check compressor terminal continuity and test winding-to-body insulation resistance.',
      expectedNormal: 'Clean winding resistance values and infinite resistance to chassis ground.',
      faultIndicator: 'Shorted windings to ground or locked-rotor thermal overload trip.',
      voicePromptEn: 'Compressor windings are shorted to ground; full compatible replacement is required.',
      voicePromptHi: 'Compressor winding ground se short hai, compatible replacement part chahiye.',
    },
    {
      id: 'ac-stock-report',
      stepNumber: 4,
      title: 'Check spare part availability & prepare visit report',
      checkInstruction: 'Ask Gemini Live to check compatible depot stock and stage the structured visit report.',
      expectedNormal: 'Stock checked and visit report ready for screen confirmation.',
      faultIndicator: 'Out-of-stock part creates a pending manager approval request.',
      voicePromptEn: 'Check stock for the required AC spare part and prepare my visit report for review.',
      voicePromptHi: 'Zaroori AC spare part ka stock check karo aur review ke liye visit report taiyar karo.',
    },
  ];
}
