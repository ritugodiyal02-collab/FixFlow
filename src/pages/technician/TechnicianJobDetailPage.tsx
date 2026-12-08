import {
  ArrowLeft,
  ClipboardPlus,
  Mic,
  MicOff,
  PhoneOff,
  RefreshCw,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '@/src/auth/AuthContext';
import { AgentActivityCard } from '@/src/components/domain/AgentActivityCard';
import { AuditTimeline } from '@/src/components/domain/AuditTimeline';
import type { DiagnosisCheckState } from '@/src/components/domain/GuidedDiagnosisPanel';
import { RevisitSchedulingCard } from '@/src/components/domain/RevisitSchedulingCard';
import { VisitHistoryList } from '@/src/components/domain/VisitHistoryList';
import { VisitReportDrawer } from '@/src/components/domain/VisitReportDrawer';
import {
  VOICE_STATE_DISPLAY,
  VoiceReportingCard,
  VoiceStateIcon,
} from '@/src/components/domain/VoiceReportingCard';
import {
  WorkflowProgressCard,
  type SupportingSectionKey,
} from '@/src/components/domain/WorkflowProgressCard';
import { Button } from '@/src/components/ui/Button';
import { CollapsibleSection } from '@/src/components/ui/CollapsibleSection';
import { ErrorState, FeedbackBanner, LoadingSkeleton } from '@/src/components/ui/StateBlocks';
import {
  JobStatusText,
  PurchaseStatusText,
  SlaSeverityText,
  StatusText,
  StockStatusText,
} from '@/src/components/ui/StatusText';
import { appConfig } from '@/src/config/env';
import { useAsyncResource } from '@/src/hooks/useAsyncResource';
import { useGeminiLiveSession } from '@/src/hooks/useGeminiLiveSession';
import { dataServices } from '@/src/services';
import type { ScheduleRevisitResult, SubmitVisitReportResult } from '@/src/types/domain';
import {
  formatApplianceCategory,
  formatCurrentTime,
  formatDateTime,
  formatInr,
  formatJobStatus,
  formatPriority,
  formatRevisitStatus,
  formatVisitOutcome,
  formatWarrantyStatus,
} from '@/src/utils/format';
import {
  buildAgentActivityFeed,
  buildGuidedDiagnosisPlan,
  deriveWorkflowSteps,
} from '@/src/utils/technicianWorkflow';

type OpenSectionsState = Record<SupportingSectionKey, boolean>;

const DEFAULT_OPEN_SECTIONS: OpenSectionsState = {
  inventory: false,
  visits: false,
  revisit: false,
  sla: false,
  audit: false,
};

export function TechnicianJobDetailPage() {
  const { user } = useAuth();
  const { jobId = '' } = useParams<{ jobId: string }>();
  const [lastRefreshed, setLastRefreshed] = useState<string | null>(null);
  const [reportDrawerOpen, setReportDrawerOpen] = useState(false);
  const [lastSubmission, setLastSubmission] = useState<SubmitVisitReportResult | null>(null);
  const [lastRevisit, setLastRevisit] = useState<ScheduleRevisitResult | null>(null);
  const [diagnosisStates, setDiagnosisStates] = useState<Record<string, DiagnosisCheckState>>({});
  const [openSections, setOpenSections] = useState<OpenSectionsState>(DEFAULT_OPEN_SECTIONS);

  const { status, data: detail, error, isRefreshing, reload, softReload } = useAsyncResource(
    (signal) => dataServices.jobs.getJobDetail(jobId, { signal }),
    [jobId],
  );

  // Reset per-job UI state when switching jobs
  useEffect(() => {
    setDiagnosisStates({});
    setLastSubmission(null);
    setLastRevisit(null);
    setLastRefreshed(null);
    setOpenSections(DEFAULT_OPEN_SECTIONS);
  }, [jobId]);

  const liveSession = useGeminiLiveSession({
    jobId,
    userRole: user?.role,
    onJobUpdated: softReload,
  });

  function handleRefresh() {
    setLastSubmission(null);
    setLastRevisit(null);
    softReload();
    setLastRefreshed(formatCurrentTime());
  }

  function handleVisitSubmitted(result: SubmitVisitReportResult) {
    setReportDrawerOpen(false);
    setLastRefreshed(null);
    setLastRevisit(null);
    setLastSubmission(result);
    setOpenSections((prev) => ({
      ...prev,
      visits: true,
      inventory: Boolean(result.inventoryCheck || result.purchaseRequest) || prev.inventory,
    }));
    softReload();
  }

  function handleRevisitScheduled(result: ScheduleRevisitResult) {
    setLastRefreshed(null);
    setLastSubmission(null);
    setLastRevisit(result);
    setOpenSections((prev) => ({ ...prev, revisit: true }));
    softReload();
  }

  function handleUpdateDiagnosisState(stepId: string, nextState: DiagnosisCheckState) {
    setDiagnosisStates((prev) => ({ ...prev, [stepId]: nextState }));
  }

  function toggleSection(key: keyof OpenSectionsState) {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  function handleInspectSection(section: SupportingSectionKey) {
    setOpenSections((prev) => ({ ...prev, [section]: true }));
    window.requestAnimationFrame(() => {
      document
        .getElementById(`section-${section}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }

  const checkedDiagnosisCount = useMemo(
    () => Object.values(diagnosisStates).filter((state) => state !== 'pending').length,
    [diagnosisStates],
  );

  const diagnosisSteps = useMemo(
    () => (detail ? buildGuidedDiagnosisPlan(detail.job) : []),
    [detail],
  );

  const workflowSteps = useMemo(() => {
    if (!detail) return [];
    return deriveWorkflowSteps(detail, {
      connectionState: liveSession.connectionState,
      pendingReport: liveSession.pendingReport,
      pendingAction: liveSession.pendingAction,
      errorMessage: liveSession.errorMessage,
      checkedDiagnosisCount,
    });
  }, [
    detail,
    liveSession.connectionState,
    liveSession.pendingReport,
    liveSession.pendingAction,
    liveSession.errorMessage,
    checkedDiagnosisCount,
  ]);

  const agentActivities = useMemo(() => {
    if (!detail) return [];
    return buildAgentActivityFeed(detail, liveSession.sessionActivities);
  }, [detail, liveSession.sessionActivities]);

  const isAssignedToCurrentUser =
    detail && user ? detail.job.assignedTechnician.id === user.id : true;
  const isBackendMode = appConfig.dataSourceMode === 'backend';

  const openSlaAlerts = detail ? detail.slaAlerts.filter((alert) => alert.status === 'OPEN') : [];
  const latestVisit = detail?.visitReports[0] ?? null;
  const pendingPr =
    detail?.purchaseRequests.find((pr) => pr.status === 'PENDING_APPROVAL') ?? null;
  const highlightedPr = pendingPr ?? detail?.purchaseRequests[0] ?? null;
  const latestAudit = detail?.auditTrail[0] ?? null;

  const isVoiceRunning =
    liveSession.connectionState === 'connecting' || liveSession.connectionState === 'connected';
  const mobileVoiceMeta = VOICE_STATE_DISPLAY[liveSession.voiceState];

  return (
    <div className="space-y-4 pb-16 lg:pb-0">
      {/* Feedback banners (compact, only when triggered) */}
      {lastSubmission && status === 'success' && (
        <FeedbackBanner
          tone="success"
          title={`Visit report ${lastSubmission.visitReport.id} recorded (${formatVisitOutcome(lastSubmission.visitReport.outcome)})`}
          description={(() => {
            const parts: string[] = [
              `Job ${lastSubmission.jobDetail.job.id} status is now ${formatJobStatus(lastSubmission.jobDetail.job.status)}.`,
            ];
            if (lastSubmission.inventoryCheck) {
              const check = lastSubmission.inventoryCheck;
              if (check.shortageQuantity === 0) {
                parts.push(
                  `Inventory check: ${check.availableQuantity} unit(s) available for ${check.requiredQuantity} required — sufficient stock.`,
                );
              } else if (
                lastSubmission.duplicatePurchaseRequestPrevented &&
                lastSubmission.purchaseRequest
              ) {
                parts.push(
                  `Shortage of ${check.shortageQuantity} unit(s). Existing pending request ${lastSubmission.purchaseRequest.id} already covers this part.`,
                );
              } else if (lastSubmission.purchaseRequest) {
                parts.push(
                  `Shortage of ${check.shortageQuantity} unit(s). Created purchase request ${lastSubmission.purchaseRequest.id} (${formatInr(lastSubmission.purchaseRequest.totalAmountInr)}) for manager approval.`,
                );
              }
            }
            if (!isBackendMode) {
              parts.push('Saved to shared in-memory mock state only.');
            }
            return parts.join(' ');
          })()}
        />
      )}

      {lastRevisit && status === 'success' && (
        <FeedbackBanner
          tone="success"
          title={`Revisit ${lastRevisit.revisit.id} confirmed for ${lastRevisit.revisit.proposedWindow}`}
          description={`Job ${lastRevisit.jobDetail.job.id} status is now ${formatJobStatus(lastRevisit.jobDetail.job.status)}.`}
        />
      )}

      {lastRefreshed && status === 'success' && (
        <FeedbackBanner
          tone="success"
          title={`Refreshed at ${lastRefreshed}`}
          description={
            isBackendMode
              ? 'Synchronized with persisted FixFlow backend records.'
              : 'Displaying session records from the isolated mock service layer.'
          }
        />
      )}

      {status === 'loading' && <LoadingSkeleton variant="detail" />}

      {status === 'error' && (
        <ErrorState
          title="Service job unavailable"
          message={error ?? 'Could not load this job record.'}
          onRetry={reload}
          secondaryAction={
            <Link
              to="/technician/jobs"
              className="inline-flex min-h-[44px] sm:min-h-[38px] items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
            >
              Return to job list
            </Link>
          }
        />
      )}

      {status === 'success' && detail && (
        <>
          {!isAssignedToCurrentUser && (
            <FeedbackBanner
              tone="warning"
              title={`Assigned to ${detail.job.assignedTechnician.name}`}
              description="This record belongs to another technician. Server-side access control restricts cross-technician updates in backend mode."
            />
          )}

          {/* 1. COMPACT JOB HEADER BAND */}
          <header
            aria-label="Job summary"
            className="rounded-xl border border-slate-200 bg-white px-4 py-3.5 sm:px-5 space-y-2.5"
          >
            {/* Row 1: Breadcrumb + Identifiers + Secondary Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                <Link
                  to="/technician/jobs"
                  className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-slate-900 transition-colors whitespace-nowrap"
                >
                  <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Jobs</span>
                </Link>
                <span aria-hidden="true">/</span>
                <span className="font-mono font-semibold text-slate-900">{detail.job.id}</span>
                <span aria-hidden="true">·</span>
                <span>{formatApplianceCategory(detail.job.appliance.category)}</span>
                <span aria-hidden="true">·</span>
                <span>{formatPriority(detail.job.priority)} priority</span>
                <span aria-hidden="true">·</span>
                <JobStatusText status={detail.job.status} />
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setReportDrawerOpen(true)}
                >
                  <ClipboardPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Manual report</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleRefresh}
                  disabled={isRefreshing}
                  aria-label="Refresh job details"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span className="hidden sm:inline">
                    {isRefreshing ? 'Syncing...' : 'Refresh'}
                  </span>
                </Button>
              </div>
            </div>

            {/* Row 2: Job Title + Reported Issue */}
            <div className="min-w-0">
              <h1 className="text-base font-semibold tracking-tight text-slate-900 sm:text-lg leading-snug">
                {detail.job.title}
              </h1>
              <p className="mt-0.5 text-xs text-slate-600 leading-snug">
                <span className="font-medium text-slate-800">Issue: </span>
                {detail.job.reportedIssue}
              </p>
            </div>

            {/* Row 3: Dense 4-column summary strip (Appliance · Customer & Location · Technician & Slot · SLA) */}
            <dl className="grid gap-x-4 gap-y-2 border-t border-slate-100 pt-2.5 text-xs sm:grid-cols-2 lg:grid-cols-4">
              <div className="min-w-0">
                <dt className="text-[11px] text-slate-500">Appliance</dt>
                <dd className="font-medium text-slate-900 truncate">
                  {detail.job.appliance.brand} {detail.job.appliance.modelNumber}
                </dd>
                <dd className="text-[11px] text-slate-500 truncate">
                  {detail.job.appliance.capacityLabel} ·{' '}
                  {formatWarrantyStatus(detail.job.appliance.warrantyStatus)}
                </dd>
              </div>

              <div className="min-w-0">
                <dt className="text-[11px] text-slate-500">Customer & location</dt>
                <dd className="font-medium text-slate-900 truncate">
                  {detail.job.customer.name} · {detail.job.customer.locality},{' '}
                  {detail.job.customer.city}
                </dd>
                <dd className="text-[11px] text-slate-500 truncate">
                  <span className="font-mono tabular-nums">{detail.job.customer.phone}</span> ·{' '}
                  {detail.job.customer.addressLine}
                </dd>
              </div>

              <div className="min-w-0">
                <dt className="text-[11px] text-slate-500">Technician & visit slot</dt>
                <dd className="font-medium text-slate-900 truncate">
                  {detail.job.assignedTechnician.name} · {detail.job.assignedTechnician.zone}
                </dd>
                <dd className="text-[11px] text-slate-500 truncate">{detail.job.scheduledSlot}</dd>
              </div>

              <div className="min-w-0">
                <dt className="text-[11px] text-slate-500">SLA deadline</dt>
                <dd className="flex flex-wrap items-center gap-x-2">
                  <span className="font-mono font-medium text-slate-900 tabular-nums">
                    {formatDateTime(detail.job.slaDeadlineIso)}
                  </span>
                  {openSlaAlerts.length > 0 ? (
                    <span className="font-mono text-[11px] font-medium text-red-700 tabular-nums">
                      ({openSlaAlerts[0].hoursRemaining.toFixed(1)}h left)
                    </span>
                  ) : (
                    <span className="text-[11px] font-medium text-emerald-700">On track</span>
                  )}
                </dd>
                <dd className="text-[11px] text-slate-500 truncate">
                  Updated {formatDateTime(detail.job.updatedAtIso)}
                </dd>
              </div>
            </dl>
          </header>

          {/* 2 & 3. TWO-COLUMN DESKTOP WORKSPACE (Main Left: Gemini Live + Collapsible Records | Sticky Right: Workflow Sidebar) */}
          <div className="grid gap-4 lg:grid-cols-12 items-start">
            {/* MAIN LEFT / CENTRE COLUMN */}
            <div className="space-y-3 lg:col-span-8 min-w-0">
              {/* Primary Centerpiece: Gemini Live */}
              <VoiceReportingCard
                job={detail.job}
                liveSession={liveSession}
                diagnosisSteps={diagnosisSteps}
                diagnosisStates={diagnosisStates}
                onUpdateDiagnosisState={handleUpdateDiagnosisState}
                onOpenManualReport={() => setReportDrawerOpen(true)}
              />

              {/* 4. SUPPORTING INFORMATION — COMPACT COLLAPSIBLE SECTIONS WITH VISIBLE STATUS INDICATORS */}
              <div aria-label="Supporting job records" className="space-y-2.5">
                {/* Inventory & Purchase Requests */}
                <CollapsibleSection
                  id="section-inventory"
                  title="Inventory & purchase requests"
                  open={openSections.inventory}
                  onToggle={() => toggleSection('inventory')}
                  summary={
                    <>
                      {detail.latestInventoryCheck ? (
                        <>
                          <StockStatusText availability={detail.latestInventoryCheck.availability} />
                          <span className="font-mono tabular-nums text-slate-600">
                            {detail.latestInventoryCheck.availableQuantity}/
                            {detail.latestInventoryCheck.requiredQuantity} avail
                          </span>
                        </>
                      ) : (
                        <span>No stock check</span>
                      )}
                      <span aria-hidden="true">·</span>
                      {highlightedPr ? (
                        <>
                          <PurchaseStatusText status={highlightedPr.status} />
                          <span className="font-mono tabular-nums text-slate-700">
                            {highlightedPr.id} ({formatInr(highlightedPr.totalAmountInr)})
                          </span>
                        </>
                      ) : (
                        <span>No purchase requests</span>
                      )}
                    </>
                  }
                >
                  <div className="space-y-4">
                    {detail.latestInventoryCheck ? (
                      <div className="text-sm space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-slate-900">
                            {detail.latestInventoryCheck.partName}
                          </span>
                          <StockStatusText
                            availability={detail.latestInventoryCheck.availability}
                          />
                        </div>

                        <p className="text-xs text-slate-600">
                          <span className="font-mono font-medium text-slate-800">
                            {detail.latestInventoryCheck.partId}
                          </span>{' '}
                          · {detail.latestInventoryCheck.warehouseLocation} · Checked{' '}
                          <span className="font-mono tabular-nums">
                            {formatDateTime(detail.latestInventoryCheck.checkedAtIso)}
                          </span>
                          {detail.latestInventoryCheck.visitReportId && (
                            <>
                              {' '}
                              · Visit{' '}
                              <span className="font-mono">
                                {detail.latestInventoryCheck.visitReportId}
                              </span>
                            </>
                          )}
                        </p>

                        <dl className="grid grid-cols-3 gap-3 rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2 text-xs">
                          <div>
                            <dt className="text-slate-500">Required</dt>
                            <dd className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                              {detail.latestInventoryCheck.requiredQuantity}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-slate-500">Available</dt>
                            <dd className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                              {detail.latestInventoryCheck.availableQuantity}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-slate-500">Shortage</dt>
                            <dd
                              className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${
                                detail.latestInventoryCheck.shortageQuantity > 0
                                  ? 'text-red-700'
                                  : 'text-emerald-700'
                              }`}
                            >
                              {detail.latestInventoryCheck.shortageQuantity}
                            </dd>
                          </div>
                        </dl>

                        <p className="text-xs text-slate-600">
                          {detail.latestInventoryCheck.shortageQuantity === 0
                            ? 'Sufficient stock is available in depot inventory. No purchase request is required (stock is not deducted at visit check).'
                            : `Shortage of ${detail.latestInventoryCheck.shortageQuantity} unit(s) identified. Manager approval is required before procurement (stock is not deducted at visit check).`}
                        </p>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">
                        No inventory check recorded yet. Ask Gemini Live to check compatible part
                        stock or submit an incomplete visit report with a required spare part.
                      </p>
                    )}

                    {detail.purchaseRequests.length > 0 && (
                      <div className="border-t border-slate-100 pt-3 divide-y divide-slate-100">
                        {detail.purchaseRequests.map((pr) => (
                          <div
                            key={pr.id}
                            className="py-2.5 first:pt-0 last:pb-0 space-y-1 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono font-medium text-slate-900">
                                {pr.id} · {pr.partId}
                                {pr.visitReportId ? ` · ${pr.visitReportId}` : ''}
                              </span>
                              <PurchaseStatusText status={pr.status} />
                            </div>
                            <p className="text-sm text-slate-800">{pr.partName}</p>
                            <p className="text-slate-600 tabular-nums">
                              Order qty {pr.shortageQuantity} (Req {pr.requiredQuantity} · Avail{' '}
                              {pr.availableQuantity}) · Unit {formatInr(pr.quote.unitPriceInr)} ·
                              Est.{' '}
                              <span className="font-mono font-medium text-slate-900">
                                {formatInr(pr.totalAmountInr)}
                              </span>
                            </p>
                            <p className="text-slate-500">
                              Supplier: {pr.quote.supplierName} · Ref{' '}
                              <span className="font-mono">{pr.quote.quoteReference}</span>
                            </p>
                            {pr.decidedByManagerName && (
                              <p className="text-slate-600">
                                {pr.status === 'APPROVED' ? 'Approved' : 'Rejected'} by{' '}
                                <span className="font-medium text-slate-900">
                                  {pr.decidedByManagerName}
                                </span>
                                {pr.decidedAtIso ? ` (${formatDateTime(pr.decidedAtIso)})` : ''}
                                {pr.decisionNote
                                  ? ` · ${pr.status === 'REJECTED' ? 'Reason' : 'Note'}: ${pr.decisionNote}`
                                  : '.'}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </CollapsibleSection>

                {/* Visit History */}
                <CollapsibleSection
                  id="section-visits"
                  title="Visit history"
                  open={openSections.visits}
                  onToggle={() => toggleSection('visits')}
                  summary={
                    <>
                      <span className="font-mono tabular-nums text-slate-700">
                        {detail.visitReports.length}{' '}
                        {detail.visitReports.length === 1 ? 'visit' : 'visits'}
                      </span>
                      {latestVisit && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            Latest: <span className="font-mono text-slate-800">{latestVisit.id}</span>{' '}
                            ({formatVisitOutcome(latestVisit.outcome)})
                          </span>
                        </>
                      )}
                    </>
                  }
                >
                  <VisitHistoryList reports={detail.visitReports} />
                </CollapsibleSection>

                {/* Revisit Scheduling */}
                <CollapsibleSection
                  id="section-revisit"
                  title="Revisit scheduling"
                  open={openSections.revisit}
                  onToggle={() => toggleSection('revisit')}
                  summary={
                    detail.revisit ? (
                      <>
                        <StatusText
                          label={formatRevisitStatus(detail.revisit.status)}
                          tone="success"
                        />
                        <span className="text-slate-700">{detail.revisit.proposedWindow}</span>
                      </>
                    ) : pendingPr ? (
                      <StatusText label="Awaiting manager approval" tone="warning" />
                    ) : detail.job.status === 'COMPLETED' ? (
                      <span>Job completed · no revisit needed</span>
                    ) : (
                      <span>Not scheduled · expand to check slots</span>
                    )
                  }
                >
                  <RevisitSchedulingCard
                    embedded
                    detail={detail}
                    technicianId={user?.id ?? detail.job.assignedTechnician.id}
                    technicianName={user?.displayName ?? detail.job.assignedTechnician.name}
                    onScheduled={handleRevisitScheduled}
                  />
                </CollapsibleSection>

                {/* SLA Alerts & Monitoring Details */}
                <CollapsibleSection
                  id="section-sla"
                  title="SLA alerts & compliance"
                  open={openSections.sla}
                  onToggle={() => toggleSection('sla')}
                  summary={
                    openSlaAlerts.length > 0 ? (
                      <>
                        <SlaSeverityText severity={openSlaAlerts[0].severity} />
                        <span className="font-mono text-red-700 tabular-nums">
                          {openSlaAlerts[0].hoursRemaining.toFixed(1)}h left
                        </span>
                      </>
                    ) : (
                      <>
                        <StatusText label="On track" tone="success" />
                        <span className="font-mono tabular-nums text-slate-600">
                          Due {formatDateTime(detail.job.slaDeadlineIso)}
                        </span>
                      </>
                    )
                  }
                >
                  <div className="space-y-3 text-xs">
                    <dl className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <dt className="text-slate-500">Committed SLA deadline</dt>
                        <dd className="mt-0.5 font-mono font-medium text-slate-900 tabular-nums">
                          {formatDateTime(detail.job.slaDeadlineIso)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Priority</dt>
                        <dd className="mt-0.5 font-medium text-slate-900">
                          {formatPriority(detail.job.priority)}
                        </dd>
                      </div>
                    </dl>

                    {detail.slaAlerts.length === 0 ? (
                      <p className="border-t border-slate-100 pt-2.5 text-slate-500">
                        No open or historical SLA alerts recorded for this job.
                      </p>
                    ) : (
                      <ol className="divide-y divide-slate-100 border-t border-slate-100 pt-2">
                        {detail.slaAlerts.map((alert) => (
                          <li key={alert.id} className="py-2.5 first:pt-1 last:pb-0 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-medium text-slate-900">
                                {alert.id}
                              </span>
                              {alert.status === 'OPEN' ? (
                                <span className="font-mono font-medium text-red-700 tabular-nums">
                                  {alert.hoursRemaining.toFixed(1)}h left
                                </span>
                              ) : (
                                <StatusText label="Resolved" tone="success" />
                              )}
                            </div>
                            <p className="text-slate-700 leading-relaxed">{alert.delayReason}</p>
                            <p className="text-slate-500 leading-relaxed">
                              Recommended action: {alert.recommendedAction}
                            </p>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                </CollapsibleSection>

                {/* Workflow Audit Trail */}
                <CollapsibleSection
                  id="section-audit"
                  title="Workflow audit trail"
                  open={openSections.audit}
                  onToggle={() => toggleSection('audit')}
                  summary={
                    <>
                      <span className="font-mono tabular-nums text-slate-700">
                        {detail.auditTrail.length}{' '}
                        {detail.auditTrail.length === 1 ? 'event' : 'events'}
                      </span>
                      {latestAudit && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-slate-700">{latestAudit.action}</span>
                          <span className="font-mono tabular-nums">
                            ({formatDateTime(latestAudit.timestampIso)})
                          </span>
                        </>
                      )}
                    </>
                  }
                >
                  <AuditTimeline entries={detail.auditTrail} />
                </CollapsibleSection>
              </div>
            </div>

            {/* 3. STICKY RIGHT SIDEBAR — WORKFLOW ACTIVITY & CHECKPOINTS */}
            <aside
              aria-label="Workflow sidebar"
              className="space-y-3 lg:col-span-4 lg:sticky lg:top-[72px] lg:max-h-[calc(100vh-88px)] lg:overflow-y-auto"
            >
              <WorkflowProgressCard
                steps={workflowSteps}
                detail={detail}
                onInspectSection={handleInspectSection}
              />
              <AgentActivityCard activities={agentActivities} isRefreshing={isRefreshing} />
            </aside>
          </div>

          {/* Mobile Sticky Voice Controls Bar (48px height, hidden on lg+ desktop) */}
          <div
            aria-label="Quick voice controls"
            className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-12 border-t border-slate-200 bg-white/95 backdrop-blur-xs px-4"
          >
            <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-3">
              <div className={`flex items-center gap-2 min-w-0 text-xs font-semibold ${mobileVoiceMeta.toneClass}`}>
                <VoiceStateIcon state={liveSession.voiceState} />
                <span className="truncate">Gemini Live · {mobileVoiceMeta.label}</span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {!isVoiceRunning ? (
                  <button
                    type="button"
                    onClick={() => void liveSession.startSession()}
                    disabled={!liveSession.canStartSession}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-700 px-3 text-xs font-medium text-white hover:bg-blue-800 disabled:bg-slate-200 disabled:text-slate-500 whitespace-nowrap"
                  >
                    <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Start Live</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={liveSession.toggleMute}
                      disabled={
                        liveSession.connectionState !== 'connected' ||
                        Boolean(liveSession.pendingReport || liveSession.pendingAction)
                      }
                      aria-pressed={liveSession.isMuted}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 disabled:text-slate-400 whitespace-nowrap"
                    >
                      {liveSession.isMuted ? (
                        <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{liveSession.isMuted ? 'Unmute' : 'Mute'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={liveSession.stopSession}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-red-700 whitespace-nowrap"
                    >
                      <PhoneOff className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>End</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          <VisitReportDrawer
            open={reportDrawerOpen}
            job={detail.job}
            technicianId={user?.id ?? detail.job.assignedTechnician.id}
            technicianName={user?.displayName ?? detail.job.assignedTechnician.name}
            onClose={() => setReportDrawerOpen(false)}
            onSubmitted={handleVisitSubmitted}
          />
        </>
      )}
    </div>
  );
}
