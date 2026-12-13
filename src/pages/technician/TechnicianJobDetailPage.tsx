import {
  ArrowLeft,
  ClipboardPlus,
  Mic,
  MicOff,
  PhoneOff,
  RefreshCw,
  User,
  MapPin,
  Wrench,
  Clock,
  ShieldAlert,
  ShoppingCart,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '@/src/auth/AuthContext';
import { AgentActivityCard } from '@/src/components/domain/AgentActivityCard';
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
} from '@/src/components/domain/WorkflowProgressCard';
import { usePolling } from '@/src/hooks/usePolling';
import { Button } from '@/src/components/ui/Button';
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
  deriveWorkflowSteps,
} from '@/src/utils/technicianWorkflow';
import { SegmentedControl, type SegmentedOption } from '@/src/components/ui/SegmentedControl';

type TabKey = 'OVERVIEW' | 'PARTS' | 'REVISITS' | 'HISTORY';

export function TechnicianJobDetailPage() {
  const { user } = useAuth();
  const { jobId = '' } = useParams<{ jobId: string }>();
  const [activeTab, setActiveTab] = useState<TabKey>('OVERVIEW');
  const [lastRefreshed, setLastRefreshed] = useState<string | null>(null);
  const [reportDrawerOpen, setReportDrawerOpen] = useState(false);
  const [lastSubmission, setLastSubmission] = useState<SubmitVisitReportResult | null>(null);
  const [lastRevisit, setLastRevisit] = useState<ScheduleRevisitResult | null>(null);

  const { status, data: detail, error, isRefreshing, reload, softReload } = useAsyncResource(
    (signal) => dataServices.jobs.getJobDetail(jobId, { signal }),
    [jobId],
  );

  // Background polling for manager approval status
  usePolling({
    enabled:
      status === 'success' &&
      (detail?.job.status === 'AWAITING_APPROVAL' ||
        detail?.purchaseRequests.some((pr) => pr.status === 'PENDING_APPROVAL')),
    intervalMs: 8000, // Reduced from 20000 for a more responsive demo feel
    onPoll: softReload,
    isRefreshing,
  });

  // Reset per-job UI state when switching jobs
  useEffect(() => {
    setLastSubmission(null);
    setLastRevisit(null);
    setLastRefreshed(null);
    setActiveTab('OVERVIEW');
  }, [jobId]);

  const liveSession = useGeminiLiveSession({
    jobId,
    userRole: user?.role,
    technicianId: user?.id,
    technicianName: user?.displayName,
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
    if (result.inventoryCheck || result.purchaseRequest) {
      setActiveTab('PARTS');
    } else {
      setActiveTab('HISTORY');
    }
    softReload();
  }

  function handleRevisitScheduled(result: ScheduleRevisitResult) {
    setLastRefreshed(null);
    setLastSubmission(null);
    setLastRevisit(result);
    setActiveTab('REVISITS');
    softReload();
  }

  const workflowSteps = useMemo(() => {
    if (!detail) return [];
    return deriveWorkflowSteps(detail, {
      connectionState: liveSession.connectionState,
      pendingReport: liveSession.pendingReport,
      pendingAction: liveSession.pendingAction,
      errorMessage: liveSession.errorMessage,
    });
  }, [
    detail,
    liveSession.connectionState,
    liveSession.pendingReport,
    liveSession.pendingAction,
    liveSession.errorMessage,
  ]);

  const agentActivities = useMemo(() => {
    if (!detail) return [];
    return buildAgentActivityFeed(detail, liveSession.sessionActivities);
  }, [detail, liveSession.sessionActivities]);

  const isAssignedToCurrentUser =
    detail && user ? detail.job.assignedTechnician.id === user.id : true;
  const isBackendMode = appConfig.dataSourceMode === 'backend';

  const openSlaAlerts = detail ? detail.slaAlerts.filter((alert) => alert.status === 'OPEN') : [];

  const isVoiceRunning =
    liveSession.connectionState === 'connecting' || liveSession.connectionState === 'connected';
  const mobileVoiceMeta = VOICE_STATE_DISPLAY[liveSession.voiceState];

  const tabOptions: readonly SegmentedOption<TabKey>[] = [
    { value: 'OVERVIEW', label: 'Overview' },
    { value: 'PARTS', label: 'Parts & Procurement' },
    { value: 'REVISITS', label: 'Revisits' },
    { value: 'HISTORY', label: 'Visit History' },
  ];

  return (
    <div className="space-y-6 pb-20 lg:pb-8">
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
            className="rounded-2xl border border-border-base bg-card-bg p-5 sm:p-6 space-y-4 shadow-sm relative overflow-hidden"
          >
             <div className="absolute top-0 right-0 w-32 h-32 bg-emerald-50 rounded-full -mr-16 -mt-16 opacity-50 pointer-events-none" />
            
            {/* Row 1: Breadcrumb + Identifiers + Secondary Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 relative z-10">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] font-black uppercase tracking-widest text-slate-400">
                <Link
                  to="/technician/jobs"
                  className="inline-flex items-center gap-1 text-primary-emerald hover:text-emerald-800 transition-colors whitespace-nowrap"
                >
                  <ArrowLeft className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Queue</span>
                </Link>
                <span aria-hidden="true" className="opacity-30">|</span>
                <span className="text-slate-900">{detail.job.id}</span>
                <span aria-hidden="true" className="opacity-30">|</span>
                <span className="text-emerald-600 font-black">{formatPriority(detail.job.priority)} priority</span>
                <span aria-hidden="true" className="opacity-30">|</span>
                <JobStatusText job={detail.job} />
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setReportDrawerOpen(true)}
                  className="bg-white border-emerald-100 text-emerald-800 font-bold uppercase tracking-widest text-[9px]"
                >
                  <ClipboardPlus className="h-3 w-3" />
                  <span>Manual Form</span>
                </Button>
                <button
                  onClick={handleRefresh}
                  disabled={isRefreshing}
                  className={`p-2 rounded-lg bg-panel-bg border border-border-base text-slate-400 hover:text-primary-emerald hover:border-emerald-200 transition-all active:scale-95 ${isRefreshing ? 'animate-spin' : ''}`}
                >
                  <RefreshCw className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Row 2: Job Title + Reported Issue */}
            <div className="min-w-0 relative z-10">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 leading-tight uppercase">
                {detail.job.title}
              </h1>
              <div className="mt-2 flex items-start gap-2 bg-panel-bg p-3 rounded-xl border border-slate-100">
                 <Wrench className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                 <p className="text-xs text-slate-600 leading-relaxed font-medium">
                   {detail.job.reportedIssue}
                 </p>
              </div>
            </div>

            {/* Row 3: Dense 4-column summary strip */}
            <dl className="grid gap-4 border-t border-slate-100 pt-5 text-xs sm:grid-cols-2 lg:grid-cols-4 relative z-10">
              <div className="min-w-0 flex gap-3">
                <div className="h-8 w-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0 border border-emerald-100">
                   <Wrench className="h-4 w-4" />
                </div>
                <div>
                  <dt className="text-[10px] font-black uppercase tracking-widest text-slate-400">Unit Info</dt>
                  <dd className="font-bold text-slate-900 truncate">
                    {detail.job.appliance.brand} {detail.job.appliance.modelNumber}
                  </dd>
                  <dd className="text-[10px] text-slate-400 font-bold uppercase tracking-tighter truncate">
                    {detail.job.appliance.capacityLabel} · {formatWarrantyStatus(detail.job.appliance.warrantyStatus)}
                  </dd>
                </div>
              </div>

              <div className="min-w-0 flex gap-3">
                <div className="h-8 w-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0 border border-blue-100">
                   <User className="h-4 w-4" />
                </div>
                <div>
                  <dt className="text-[10px] font-black uppercase tracking-widest text-slate-400">Contact</dt>
                  <dd className="font-bold text-slate-900 truncate">
                    {detail.job.customer.name}
                  </dd>
                  <dd className="text-[10px] text-slate-400 font-bold uppercase tracking-tighter truncate">
                    {detail.job.customer.phone}
                  </dd>
                </div>
              </div>

              <div className="min-w-0 flex gap-3">
                <div className="h-8 w-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0 border border-amber-100">
                   <MapPin className="h-4 w-4" />
                </div>
                <div>
                  <dt className="text-[10px] font-black uppercase tracking-widest text-slate-400">Site Location</dt>
                  <dd className="font-bold text-slate-900 truncate">
                    {detail.job.customer.locality}
                  </dd>
                  <dd className="text-[10px] text-slate-400 font-bold uppercase tracking-tighter truncate">
                    {detail.job.customer.city}
                  </dd>
                </div>
              </div>

              <div className="min-w-0 flex gap-3">
                <div className="h-8 w-8 rounded-lg bg-red-50 text-red-600 flex items-center justify-center shrink-0 border border-red-100">
                   <Clock className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <dt className="text-[10px] font-black uppercase tracking-widest text-slate-400">SLA Timer</dt>
                  <dd className="flex flex-wrap items-center gap-x-2">
                    <span className="font-bold text-slate-900 tabular-nums">
                      {formatDateTime(detail.job.slaDeadlineIso).split('·')[0]}
                    </span>
                    {openSlaAlerts.length > 0 ? (
                      <span className="font-black text-[9px] text-red-600 bg-red-50 px-1.5 py-0.5 rounded border border-red-100">
                        {openSlaAlerts[0].hoursRemaining.toFixed(1)}H LEFT
                      </span>
                    ) : (
                      <span className="text-[10px] font-black text-emerald-600 uppercase tracking-tighter">On Track</span>
                    )}
                  </dd>
                </div>
              </div>
            </dl>
          </header>

          <div className="flex flex-col gap-6">
            {/* Primary Centerpiece: FixFlow Voice Assistant */}
            <VoiceReportingCard
              job={detail.job}
              liveSession={liveSession}
              onOpenManualReport={() => setReportDrawerOpen(true)}
            />

            {/* Tabbed Job Details */}
            <div className="space-y-6">
              <div className="sticky top-[64px] z-20 -mx-4 px-4 py-3 bg-page-bg/95 backdrop-blur-sm sm:static sm:mx-0 sm:px-0 sm:py-0 sm:bg-transparent sm:backdrop-none border-b border-border-base sm:border-0">
                <SegmentedControl
                  options={tabOptions}
                  value={activeTab}
                  onChange={setActiveTab}
                  ariaLabel="Job details tabs"
                />
              </div>

              <div className="space-y-6">
                {activeTab === 'OVERVIEW' && (
                  <div className="grid gap-6 lg:grid-cols-12">
                    <div className="space-y-6 lg:col-span-7">
                      {/* Job Status & SLA Summary */}
                      <section className="rounded-2xl border border-border-base bg-card-bg p-5 sm:p-6 shadow-sm">
                        <div className="flex items-center gap-3 mb-6">
                           <div className="h-6 w-1 bg-primary-emerald rounded-full" />
                           <h2 className="text-xs font-black uppercase tracking-[0.2em] text-slate-400">Job Status & SLA</h2>
                        </div>
                        <dl className="grid gap-6 sm:grid-cols-2">
                          <div className="rounded-2xl border border-slate-100 bg-panel-bg p-4 flex flex-col justify-between h-32 group hover:border-emerald-200 transition-colors">
                            <dt className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1">
                              Current Phase
                            </dt>
                            <dd>
                              <JobStatusText status={detail.job.status} />
                            </dd>
                            <p className="text-[10px] font-bold text-slate-400 mt-2 uppercase tracking-tighter">LAST UPDATED {formatDateTime(detail.job.updatedAtIso).split('·')[1]}</p>
                          </div>
                          <div className="rounded-2xl border border-slate-100 bg-panel-bg p-4 flex flex-col justify-between h-32 group hover:border-emerald-200 transition-colors">
                            <dt className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1">
                              SLA Compliance
                            </dt>
                            <dd>
                              {openSlaAlerts.length > 0 ? (
                                <div className="flex items-center gap-2">
                                  <SlaSeverityText severity={openSlaAlerts[0].severity} />
                                  <span className="text-xs font-black text-red-700 tabular-nums">
                                    {openSlaAlerts[0].hoursRemaining.toFixed(1)}H REMAINING
                                  </span>
                                </div>
                              ) : (
                                <StatusText label="ON TRACK" tone="success" />
                              )}
                            </dd>
                            <p className="text-[10px] font-bold text-slate-400 mt-2 italic uppercase tracking-tighter">DUE {formatDateTime(detail.job.slaDeadlineIso)}</p>
                          </div>
                        </dl>
                        {openSlaAlerts.length > 0 && (
                          <div className="mt-4 p-4 rounded-xl bg-error-highlight border border-red-100 flex gap-3">
                             <ShieldAlert className="h-5 w-5 text-red-600 shrink-0" />
                             <div>
                                <p className="text-xs text-red-900 font-bold uppercase tracking-tight">
                                  SLA Breach Risk Detected
                                </p>
                                <p className="text-[11px] text-red-800 mt-1 font-medium leading-relaxed">
                                  {openSlaAlerts[0].delayReason} · {openSlaAlerts[0].recommendedAction}
                                </p>
                             </div>
                          </div>
                        )}
                      </section>

                      {/* Customer Details */}
                      <section className="rounded-2xl border border-border-base bg-card-bg p-5 sm:p-6 shadow-sm">
                         <div className="flex items-center gap-3 mb-6">
                           <div className="h-6 w-1 bg-primary-emerald rounded-full" />
                           <h2 className="text-xs font-black uppercase tracking-[0.2em] text-slate-400">Customer Records</h2>
                        </div>
                        <dl className="grid gap-x-6 gap-y-6 sm:grid-cols-2">
                          <div className="bg-panel-bg p-4 rounded-xl border border-slate-100">
                            <dt className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1">Service Requester</dt>
                            <dd className="text-sm font-black text-slate-900">{detail.job.customer.name}</dd>
                            <dd className="mt-1 flex items-center gap-2">
                               <span className="text-xs font-mono font-bold text-emerald-700 bg-white px-2 py-0.5 rounded border border-emerald-100">{detail.job.customer.phone}</span>
                            </dd>
                          </div>
                          <div className="bg-panel-bg p-4 rounded-xl border border-slate-100">
                             <dt className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1">Preferred Time</dt>
                             <dd className="text-xs font-bold text-slate-700">{detail.job.customer.preferredWindow}</dd>
                          </div>
                          <div className="sm:col-span-2 bg-panel-bg p-4 rounded-xl border border-slate-100">
                            <dt className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1">Full Service Address</dt>
                            <dd className="text-sm font-bold text-slate-900 leading-snug">
                              {detail.job.customer.addressLine}, {detail.job.customer.locality}, {detail.job.customer.city}
                            </dd>
                          </div>
                        </dl>
                      </section>
                    </div>

                    <div className="space-y-6 lg:col-span-5">
                      <WorkflowProgressCard steps={workflowSteps} />
                      <AgentActivityCard activities={agentActivities} isRefreshing={isRefreshing} />
                    </div>
                  </div>
                )}

                {activeTab === 'PARTS' && (
                  <div className="max-w-4xl mx-auto w-full">
                    <section className="rounded-2xl border border-border-base bg-card-bg p-6 sm:p-8 shadow-sm">
                      <div className="mb-8 flex items-center justify-between gap-4 border-b border-slate-100 pb-6">
                        <div className="space-y-1">
                           <h2 className="text-lg font-black text-slate-900 uppercase tracking-tight">Parts & Procurement</h2>
                           <p className="text-xs text-slate-500 font-medium italic">Spares coordination and inventory tracking.</p>
                        </div>
                        {detail.latestInventoryCheck && (
                          <StockStatusText availability={detail.latestInventoryCheck.availability} />
                        )}
                      </div>

                      <div className="space-y-10">
                        {/* Stock Check Info */}
                        <div className="space-y-4">
                          <h3 className="text-xs font-black uppercase tracking-widest text-slate-400 bg-panel-bg inline-block px-3 py-1 rounded-full border border-border-base">Inventory Information</h3>
                          {detail.latestInventoryCheck ? (
                            <div className="space-y-5">
                              <dl className="grid gap-x-6 gap-y-6 sm:grid-cols-2">
                                <div className="min-w-0 bg-panel-bg p-4 rounded-xl border border-slate-100">
                                  <dt className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-2">Required Spare Component</dt>
                                  <dd className="text-base font-black text-slate-900 leading-tight mb-1">{detail.latestInventoryCheck.partName}</dd>
                                  <dd className="text-[10px] font-bold text-primary-emerald bg-white px-2 py-0.5 rounded border border-emerald-100 inline-block font-mono tracking-tighter shadow-xs">{detail.latestInventoryCheck.partId}</dd>
                                </div>
                                <div className="bg-panel-bg p-4 rounded-xl border border-slate-100">
                                  <dt className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-2">Current Depot Stock</dt>
                                  <dd className="flex items-center gap-3">
                                    <StockStatusText availability={detail.latestInventoryCheck.availability} />
                                    <span className="font-mono text-sm font-black text-slate-900 tabular-nums">
                                      {detail.latestInventoryCheck.availableQuantity} / {detail.latestInventoryCheck.requiredQuantity}
                                    </span>
                                  </dd>
                                  <p className="text-[10px] font-bold text-slate-400 mt-2 uppercase tracking-tighter">Units available for deployment</p>
                                </div>
                              </dl>
                              <div className="flex items-center gap-2 text-[10px] font-bold text-slate-500 bg-slate-50 p-2 px-4 rounded-lg border border-slate-100 w-full">
                                <MapPin className="h-3 w-3" />
                                <span>Checked at {detail.latestInventoryCheck.warehouseLocation} on {formatDateTime(detail.latestInventoryCheck.checkedAtIso)}</span>
                              </div>
                            </div>
                          ) : (
                            <div className="p-8 text-center bg-panel-bg rounded-2xl border-2 border-dashed border-slate-200">
                               <p className="text-sm text-slate-400 font-bold italic">No inventory scans recorded yet.</p>
                            </div>
                          )}
                        </div>

                        {/* Purchase Requests */}
                        <div className="space-y-6 border-t border-slate-100 pt-10">
                          <h3 className="text-xs font-black uppercase tracking-widest text-slate-400 bg-panel-bg inline-block px-3 py-1 rounded-full border border-border-base">Procurement History</h3>
                          {detail.purchaseRequests.length > 0 ? (
                            <div className="space-y-4">
                              {detail.purchaseRequests.map((pr) => (
                                <div key={pr.id} className="p-5 rounded-2xl border border-border-base bg-white shadow-xs space-y-5 group hover:border-emerald-300 transition-all">
                                  <div className="flex items-center justify-between gap-4">
                                     <div className="flex items-center gap-3">
                                        <div className="h-8 w-8 bg-emerald-50 rounded-lg flex items-center justify-center text-primary-emerald border border-emerald-100">
                                           <ShoppingCart className="h-4 w-4" />
                                        </div>
                                        <span className="font-mono text-xs font-black text-slate-900">{pr.id}</span>
                                     </div>
                                     <PurchaseStatusText status={pr.status} />
                                  </div>

                                  <dl className="grid gap-x-6 gap-y-6 sm:grid-cols-2 lg:grid-cols-3 border-t border-slate-50 pt-5">
                                    <div className="bg-panel-bg p-3 rounded-xl border border-slate-50">
                                      <dt className="text-[9px] font-black uppercase tracking-[0.15em] text-slate-400 mb-2">Manager Review</dt>
                                      <dd className="mt-1">
                                        {pr.decidedByManagerName ? (
                                          <div className="space-y-1">
                                            <p className="text-xs font-black text-slate-900 leading-tight">{pr.decidedByManagerName}</p>
                                            {pr.decisionNote && <p className="text-[10px] text-slate-500 font-bold italic leading-tight">"{pr.decisionNote}"</p>}
                                          </div>
                                        ) : (
                                          <span className="text-[10px] font-black text-amber-600 uppercase tracking-widest animate-pulse">In Review...</span>
                                        )}
                                      </dd>
                                    </div>
                                    <div className="bg-panel-bg p-3 rounded-xl border border-slate-50">
                                      <dt className="text-[9px] font-black uppercase tracking-[0.15em] text-slate-400 mb-2">Total Estimate</dt>
                                      <dd className="mt-1">
                                        <p className="font-mono text-base font-black text-slate-900 tabular-nums leading-tight">{formatInr(pr.totalAmountInr)}</p>
                                        <p className="text-[9px] text-slate-400 font-black uppercase tracking-tighter mt-1">{pr.shortageQuantity}x units · {formatInr(pr.quote.unitPriceInr)} unit</p>
                                      </dd>
                                    </div>
                                    <div className="bg-panel-bg p-3 rounded-xl border border-slate-50 lg:col-span-1">
                                       <dt className="text-[9px] font-black uppercase tracking-[0.15em] text-slate-400 mb-2">Request Origin</dt>
                                       <dd className="text-[10px] font-bold text-slate-600 leading-tight">
                                          {formatDateTime(pr.requestedAtIso)}
                                       </dd>
                                       <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mt-1">Technician: {pr.requestedByTechnicianName}</p>
                                    </div>
                                  </dl>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="p-8 text-center bg-panel-bg rounded-2xl border border-slate-100">
                               <p className="text-sm text-slate-400 font-bold italic">No procurement requests issued.</p>
                            </div>
                          )}
                        </div>
                      </div>
                    </section>
                  </div>
                )}

                {activeTab === 'REVISITS' && (
                  <div className="max-w-4xl mx-auto w-full">
                    <section className="rounded-2xl border border-border-base bg-card-bg p-6 sm:p-8 shadow-sm">
                      <div className="mb-8 flex items-center justify-between gap-4 border-b border-slate-100 pb-6">
                        <div className="space-y-1">
                           <h2 className="text-lg font-black text-slate-900 uppercase tracking-tight">Revisit Scheduling</h2>
                           <p className="text-xs text-slate-500 font-medium italic">Confirmed time slots and logistics coordination.</p>
                        </div>
                        {detail.revisit && (
                          <StatusText label={formatRevisitStatus(detail.revisit.status)} tone="success" />
                        )}
                      </div>

                      <RevisitSchedulingCard
                        embedded
                        detail={detail}
                        technicianId={user?.id ?? detail.job.assignedTechnician.id}
                        technicianName={user?.displayName ?? detail.job.assignedTechnician.name}
                        onScheduled={handleRevisitScheduled}
                      />
                    </section>
                  </div>
                )}

                {activeTab === 'HISTORY' && (
                  <div className="max-w-4xl mx-auto w-full">
                    <section className="rounded-2xl border border-border-base bg-card-bg p-6 sm:p-8 shadow-sm">
                       <div className="mb-8 border-b border-slate-100 pb-6">
                         <h2 className="text-lg font-black text-slate-900 uppercase tracking-tight">Service History</h2>
                         <p className="text-xs text-slate-500 font-medium italic">Chronological audit of field visits and diagnostic findings.</p>
                      </div>
                      <VisitHistoryList reports={detail.visitReports} />
                    </section>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Mobile Sticky Voice Controls Bar */}
          <div
            aria-label="Quick voice controls"
            className="lg:hidden fixed bottom-0 inset-x-0 z-40 h-14 border-t border-border-base bg-card-bg/95 backdrop-blur-md px-4 shadow-[0_-4px_12px_rgba(0,0,0,0.05)]"
          >
            <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-4">
              <div className={`flex items-center gap-3 min-w-0 text-xs font-black uppercase tracking-tighter ${mobileVoiceMeta.toneClass}`}>
                <div className="p-1 bg-emerald-50 rounded-md border border-emerald-100">
                   <VoiceStateIcon state={liveSession.voiceState} />
                </div>
                <span className="truncate">Assistant · {mobileVoiceMeta.label}</span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {!isVoiceRunning ? (
                  <button
                    type="button"
                    onClick={() => void liveSession.startSession()}
                    disabled={!liveSession.canStartSession}
                    className="inline-flex h-9 items-center gap-2 rounded-xl bg-emerald-600 px-4 text-xs font-black uppercase tracking-widest text-white shadow-emerald-200 shadow-md active:scale-95 transition-all whitespace-nowrap"
                  >
                    <Mic className="h-4 w-4" aria-hidden="true" />
                    <span>Start</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200">
                    <button
                      type="button"
                      onClick={liveSession.toggleMute}
                      disabled={liveSession.connectionState !== 'connected'}
                      className={`flex h-8 w-8 items-center justify-center rounded-lg transition-all ${
                        liveSession.isMuted ? 'bg-amber-100 text-amber-700 shadow-inner' : 'bg-white text-emerald-700 shadow-xs'
                      }`}
                    >
                      {liveSession.isMuted ? (
                        <MicOff className="h-4 w-4" />
                      ) : (
                        <Mic className="h-4 w-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={liveSession.stopSession}
                      className="flex h-8 items-center gap-1 px-3 rounded-lg bg-red-50 text-red-700 text-[10px] font-black uppercase tracking-widest transition-all shadow-xs"
                    >
                      <PhoneOff className="h-3.5 w-3.5" />
                      <span>End</span>
                    </button>
                  </div>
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
