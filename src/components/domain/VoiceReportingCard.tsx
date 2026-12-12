import {
  AlertCircle,
  Check,
  ClipboardCheck,
  ClipboardPlus,
  Loader2,
  Mic,
  MicOff,
  PhoneOff,
  Trash2,
  Volume2,
  WifiOff,
  X,
} from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Button } from '@/src/components/ui/Button';
import type {
  GeminiLiveSessionState,
  VoiceActivityState,
} from '@/src/hooks/useGeminiLiveSession';
import type { ServiceJob } from '@/src/types/domain';
import { formatDateTime } from '@/src/utils/format';

interface VoiceReportingCardProps {
  job: ServiceJob;
  liveSession: GeminiLiveSessionState;
  onOpenManualReport: () => void;
}

export const VOICE_STATE_DISPLAY: Record<
  VoiceActivityState,
  { label: string; toneClass: string; showLiveDot: boolean }
> = {
  disconnected: {
    label: 'Voice session inactive',
    toneClass: 'text-slate-500',
    showLiveDot: false,
  },
  connecting: {
    label: 'Connecting...',
    toneClass: 'text-emerald-700',
    showLiveDot: false,
  },
  listening: {
    label: 'Listening',
    toneClass: 'text-emerald-700',
    showLiveDot: true,
  },
  speaking: {
    label: 'AI speaking',
    toneClass: 'text-emerald-800',
    showLiveDot: true,
  },
  muted: {
    label: 'Mic muted',
    toneClass: 'text-amber-700',
    showLiveDot: false,
  },
  awaiting_confirmation: {
    label: 'Listening · review pending',
    toneClass: 'text-amber-700 font-bold',
    showLiveDot: true,
  },
  error: {
    label: 'Connection error',
    toneClass: 'text-red-700',
    showLiveDot: false,
  },
};

export function VoiceStateIcon({ state }: { state: VoiceActivityState }) {
  const iconClass = 'h-5 w-5 shrink-0';
  switch (state) {
    case 'connecting':
      return <Loader2 className={`${iconClass} animate-spin text-emerald-600`} aria-hidden="true" />;
    case 'listening':
      return <Mic className={`${iconClass} text-emerald-600`} aria-hidden="true" />;
    case 'speaking':
      return <Volume2 className={`${iconClass} text-emerald-700`} aria-hidden="true" />;
    case 'muted':
      return <MicOff className={`${iconClass} text-amber-600`} aria-hidden="true" />;
    case 'awaiting_confirmation':
      return <ClipboardCheck className={`${iconClass} text-amber-600`} aria-hidden="true" />;
    case 'error':
      return <AlertCircle className={`${iconClass} text-red-600`} aria-hidden="true" />;
    case 'disconnected':
      return <WifiOff className={`${iconClass} text-slate-400`} aria-hidden="true" />;
  }
}

function toLocalInput(iso?: string | null): string {
  if (!iso) {
    return '';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const offsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

function fromLocalInput(value: string): string | undefined {
  if (!value) {
    return undefined;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}

export function VoiceReportingCard({
  job,
  liveSession,
  onOpenManualReport,
}: VoiceReportingCardProps) {
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const {
    connectionState,
    voiceState,
    statusMessage,
    isMuted,
    micLevel,
    transcript,
    pendingReport,
    pendingAction,
    pendingPurchase,
    pendingRevisit,
    isConfirming,
    errorMessage,
    savedMessage,
    isBackendMode,
    canStartSession,
    startSession,
    stopSession,
    toggleMute,
    confirmReport,
    confirmAction,
    confirmPurchase,
    confirmRevisit,
    updateReportField,
    clearTranscript,
  } = liveSession;

  const isRunning = connectionState === 'connecting' || connectionState === 'connected';
  const stateDisplay = VOICE_STATE_DISPLAY[voiceState];
  const applianceSummary = `${job.appliance.brand} ${job.appliance.modelNumber}`;

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [transcript.length, pendingReport, pendingAction]);

  const meterBars = [0.18, 0.34, 0.5, 0.68, 0.84, 0.68, 0.5, 0.34, 0.18];

  return (
    <section
      aria-label="FixFlow Voice Assistant"
      className="rounded-2xl border border-[#C2E5BA] bg-voice-panel-bg p-5 sm:p-6 space-y-4 shadow-sm overflow-hidden relative"
    >
      {/* Decorative gradient for the voice panel */}
      <div className="absolute top-0 right-0 w-64 h-64 bg-emerald-100/30 rounded-full -mr-32 -mt-32 blur-3xl pointer-events-none" />
      
      {/* Unified Header + Primary Voice Control Bar */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between relative z-10">
        <div className="flex items-center gap-4 min-w-0">
          <div
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border-2 transition-all duration-300 ${
              voiceState === 'listening'
                ? 'border-emerald-400 bg-white shadow-emerald-100 shadow-lg scale-110'
                : voiceState === 'speaking'
                  ? 'border-emerald-300 bg-white shadow-emerald-100 shadow-md scale-105'
                  : voiceState === 'connecting'
                    ? 'border-emerald-200 bg-white animate-pulse'
                    : voiceState === 'error'
                      ? 'border-red-200 bg-white'
                      : 'border-[#D5E5D3] bg-white/50'
            }`}
          >
            <VoiceStateIcon state={voiceState} />
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 className="text-lg font-bold tracking-tight text-emerald-950">
                Voice Assistant
              </h2>
              <span
                aria-live="polite"
                className={`inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-white/60 border border-white/40 ${stateDisplay.toneClass}`}
              >
                {stateDisplay.showLiveDot && (
                  <span
                    className={`h-2 w-2 rounded-full animate-pulse ${
                      voiceState === 'speaking' ? 'bg-emerald-600' : 'bg-emerald-500'
                    }`}
                    aria-hidden="true"
                  />
                )}
                <span>{stateDisplay.label}</span>
              </span>
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-emerald-800/70 font-medium">
              <span className="truncate max-w-[200px]">{statusMessage}</span>
              <span aria-hidden="true" className="opacity-30">|</span>
              <div
                aria-label="Audio level"
                className="inline-flex h-3 items-end gap-0.5"
              >
                {meterBars.map((threshold, index) => {
                  const active =
                    voiceState === 'listening' && micLevel >= threshold * 0.45;
                  const speakingBar = voiceState === 'speaking';
                  const heightClass = active
                    ? micLevel * threshold > 0.45 ? 'h-3' : micLevel * threshold > 0.25 ? 'h-2.5' : 'h-2'
                    : speakingBar
                      ? threshold >= 0.68 ? 'h-3' : threshold >= 0.34 ? 'h-2' : 'h-1.5'
                      : 'h-1';
                  return (
                    <span
                      key={index}
                      className={`w-1 rounded-full transition-all duration-150 ${heightClass} ${
                        active
                          ? 'bg-emerald-600 shadow-[0_0_8px_rgba(5,150,105,0.5)]'
                          : speakingBar
                            ? 'bg-emerald-500/60'
                            : 'bg-emerald-200'
                      }`}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isRunning ? (
            <Button
              variant="primary"
              size="md"
              onClick={() => void startSession()}
              disabled={!canStartSession}
              className="w-full sm:w-auto shadow-emerald-200 shadow-md font-bold uppercase tracking-wider text-xs px-6"
            >
              <Mic className="h-4 w-4" aria-hidden="true" />
              <span>Start Assistant</span>
            </Button>
          ) : (
            <div className="flex items-center gap-2 p-1 bg-white/40 rounded-xl border border-white/60 backdrop-blur-sm">
              <button
                type="button"
                onClick={toggleMute}
                disabled={connectionState !== 'connected'}
                className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold transition-all ${
                  isMuted 
                    ? 'bg-amber-100 text-amber-700 shadow-inner' 
                    : 'bg-white text-emerald-700 shadow-sm hover:bg-emerald-50'
                }`}
              >
                {isMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                <span>{isMuted ? 'Unmute' : 'Mute'}</span>
              </button>
              <button 
                type="button" 
                onClick={stopSession}
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-red-50 text-red-700 text-xs font-bold hover:bg-red-100 transition-all shadow-sm"
              >
                <PhoneOff className="h-4 w-4" />
                <span>End</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Helper text shown only when voice is not active */}
      {!isRunning && transcript.length === 0 && (
         <div className="bg-white/40 rounded-xl border border-white/60 p-4 relative z-10">
            <p className="text-[11px] text-emerald-800 font-medium leading-relaxed italic">
               Troubleshoot faults on <span className="font-bold">{applianceSummary}</span>, check depot stock, and log visit reports hands-free.
            </p>
         </div>
      )}

      {!isBackendMode && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900 font-medium flex gap-3 items-center relative z-10">
          <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
          <p>
            Voice requires <span className="font-bold">backend mode</span>. 
            Manual visit reporting remains active.
          </p>
        </div>
      )}

      {errorMessage && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 font-bold flex gap-3 items-center relative z-10">
           <AlertCircle className="h-4 w-4 shrink-0" />
           {errorMessage}
        </div>
      )}

      {savedMessage && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 font-bold flex gap-3 items-center relative z-10">
           <Check className="h-4 w-4 shrink-0" />
           {savedMessage}
        </div>
      )}

      {/* Inline Confirmation: Staged Visit Report */}
      {pendingReport && (
        <div
          aria-label="Review visit report"
          className="rounded-2xl border-2 border-amber-200 bg-white p-5 space-y-4 shadow-lg relative z-10 animate-in fade-in slide-in-from-bottom-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 uppercase tracking-tight">
                Review Visit Report
              </h3>
              <p className="text-xs text-slate-500 font-medium">
                Drafted via voice session · Confirm to save
              </p>
            </div>
            <div className="px-2 py-1 rounded-md bg-amber-100 border border-amber-200 text-[10px] font-bold text-amber-700 uppercase tracking-widest">
              Action Required
            </div>
          </div>

          <p className="text-[11px] text-amber-800 font-medium">
            Voice and manual edits update this same draft. Nothing is saved until you confirm.
          </p>
          <dl className="grid gap-3 border-t border-slate-100 pt-4 text-xs sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block font-bold uppercase tracking-widest text-[9px] text-slate-400">
                Customer complaint
              </label>
              <input
                aria-label="Customer complaint"
                className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                value={pendingReport.report.customerComplaint ?? ''}
                onChange={(event) =>
                  updateReportField({ customerComplaint: event.target.value })
                }
              />
            </div>
            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-100">
              <label className="mb-1 block font-bold uppercase tracking-widest text-[9px] text-slate-400">
                Outcome
              </label>
              <select
                aria-label="Visit outcome"
                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-bold"
                value={pendingReport.report.outcome}
                onChange={(event) => updateReportField({ outcome: event.target.value })}
              >
                <option value="COMPLETED">Completed</option>
                <option value="INCOMPLETE">Incomplete</option>
                <option value="FURTHER_DIAGNOSIS_REQUIRED">Further diagnosis required</option>
              </select>
            </div>
            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-100">
              <dt className="font-bold text-slate-400 uppercase tracking-widest text-[9px] mb-1">Visit time</dt>
              <dd className="font-mono text-slate-900 font-bold">
                {formatDateTime(pendingReport.report.visitDateTimeIso)}
              </dd>
            </div>
            <div>
              <label className="mb-1 block font-bold uppercase tracking-widest text-[9px] text-slate-400">
                Visit date &amp; time
              </label>
              <input
                type="datetime-local"
                aria-label="Visit date and time"
                className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                value={toLocalInput(pendingReport.report.visitDateTimeIso)}
                onChange={(event) => {
                  const iso = fromLocalInput(event.target.value);
                  if (iso) updateReportField({ visitDateTimeIso: iso });
                }}
              />
            </div>
            <div>
              <label className="mb-1 block font-bold uppercase tracking-widest text-[9px] text-slate-400">
                Start time
              </label>
              <input
                type="datetime-local"
                aria-label="Visit start time"
                className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                value={toLocalInput(pendingReport.report.visitStartIso)}
                onChange={(event) =>
                  updateReportField({ visitStartIso: fromLocalInput(event.target.value) ?? null })
                }
              />
            </div>
            <div>
              <label className="mb-1 block font-bold uppercase tracking-widest text-[9px] text-slate-400">
                End time
              </label>
              <input
                type="datetime-local"
                aria-label="Visit end time"
                className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                value={toLocalInput(pendingReport.report.visitEndIso)}
                onChange={(event) =>
                  updateReportField({ visitEndIso: fromLocalInput(event.target.value) ?? null })
                }
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block font-bold uppercase tracking-widest text-[9px] text-slate-400">
                Work performed
              </label>
              <textarea
                aria-label="Work performed"
                rows={2}
                className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                value={pendingReport.report.workPerformed}
                onChange={(event) =>
                  updateReportField({ workPerformed: event.target.value })
                }
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block font-bold uppercase tracking-widest text-[9px] text-slate-400">
                Diagnosis
              </label>
              <textarea
                aria-label="Diagnosis"
                rows={2}
                className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-bold"
                value={pendingReport.report.diagnosis}
                onChange={(event) => updateReportField({ diagnosis: event.target.value })}
              />
            </div>
            {pendingReport.report.outcome === 'INCOMPLETE' && (
              <div className="sm:col-span-2">
                <label className="mb-1 block font-bold uppercase tracking-widest text-[9px] text-slate-400">
                  Incomplete reason
                </label>
                <input
                  aria-label="Incomplete reason"
                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                  value={pendingReport.report.incompleteReason ?? ''}
                  onChange={(event) =>
                    updateReportField({ incompleteReason: event.target.value })
                  }
                />
              </div>
            )}
            {pendingReport.report.requiredPartName && (
              <div className="sm:col-span-2 bg-emerald-50 p-2.5 rounded-lg border border-emerald-100">
                <dt className="font-bold text-emerald-600 uppercase tracking-widest text-[9px] mb-1">Required part identified</dt>
                <dd className="text-emerald-950 font-bold">
                  {pendingReport.report.requiredPartName}
                  {pendingReport.report.requiredPartSku && (
                    <span className="ml-2 font-mono text-emerald-600/70">
                      [{pendingReport.report.requiredPartSku}]
                    </span>
                  )}{' '}
                  · Qty{' '}
                  <span className="font-mono">{pendingReport.report.requiredQuantity ?? 1}</span>
                </dd>
              </div>
            )}
          </dl>

          <div className="flex items-center gap-3 pt-2">
            <button
              onClick={() => confirmReport(true)}
              disabled={isConfirming}
              className="flex-1 flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold py-2.5 rounded-xl transition-all shadow-md active:scale-95"
            >
              <Check className="h-4 w-4" />
              <span>{isConfirming ? 'Saving...' : 'Confirm & Save'}</span>
            </button>
            <button
              onClick={() => confirmReport(false)}
              disabled={isConfirming}
              className="flex items-center justify-center gap-2 bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold py-2.5 px-6 rounded-xl transition-all active:scale-95"
            >
              <X className="h-4 w-4" />
              <span>Cancel</span>
            </button>
          </div>
        </div>
      )}

      {/* Inline Confirmation: Job Completion */}
      {pendingAction && (
        <div
          aria-label="Confirm job completion"
          className="rounded-2xl border-2 border-amber-200 bg-white p-5 space-y-4 shadow-lg relative z-10 animate-in fade-in slide-in-from-bottom-2"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 uppercase tracking-tight">Finalize Job</h3>
            <div className="px-2 py-1 rounded-md bg-amber-100 border border-amber-200 text-[10px] font-bold text-amber-700 uppercase tracking-widest">
              Action Required
            </div>
          </div>
          <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
            <p className="text-xs text-slate-600 font-medium uppercase tracking-widest mb-2">Completion Note</p>
            <p className="text-sm font-bold text-slate-950">{pendingAction.summary}</p>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={() => confirmAction(true)}
              disabled={isConfirming}
              className="flex-1 flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold py-2.5 rounded-xl transition-all shadow-md"
            >
              <Check className="h-4 w-4" />
              <span>{isConfirming ? 'Updating...' : 'Confirm Completion'}</span>
            </button>
            <button
              onClick={() => confirmAction(false)}
              disabled={isConfirming}
              className="flex items-center justify-center gap-2 bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold py-2.5 px-6 rounded-xl transition-all"
            >
              <X className="h-4 w-4" />
              <span>Cancel</span>
            </button>
          </div>
        </div>
      )}

      {/* Inline Confirmation: Staged Purchase Request */}
      {pendingPurchase && (
        <div
          aria-label="Confirm purchase request"
          className="rounded-2xl border-2 border-amber-200 bg-white p-5 space-y-4 shadow-lg relative z-10 animate-in fade-in slide-in-from-bottom-2"
        >
          <h3 className="text-sm font-bold text-slate-900 uppercase tracking-tight">
            Confirm purchase request
          </h3>
          <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
            <p className="text-xs text-slate-600 font-medium uppercase tracking-widest mb-2">Summary</p>
            <p className="text-sm font-bold text-slate-950">{pendingPurchase.summary}</p>
            <p className="mt-2 text-[11px] text-slate-600">{pendingPurchase.message}</p>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => confirmPurchase(true)}
              disabled={isConfirming}
              className="flex-1 flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold py-2.5 rounded-xl transition-all shadow-md active:scale-95"
            >
              <Check className="h-4 w-4" />
              <span>{isConfirming ? 'Saving...' : 'Confirm request'}</span>
            </button>
            <button
              type="button"
              onClick={() => confirmPurchase(false)}
              disabled={isConfirming}
              className="flex items-center justify-center gap-2 bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold py-2.5 px-6 rounded-xl transition-all active:scale-95"
            >
              <X className="h-4 w-4" />
              <span>Cancel</span>
            </button>
          </div>
        </div>
      )}

      {/* Inline Confirmation: Revisit Scheduling */}
      {pendingRevisit && (
        <div
          aria-label="Confirm revisit booking"
          className="rounded-2xl border-2 border-amber-200 bg-white p-5 space-y-4 shadow-lg relative z-10 animate-in fade-in slide-in-from-bottom-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 uppercase tracking-tight">
                Confirm Revisit Booking
              </h3>
              <p className="text-xs text-slate-500 font-medium">
                Review appointment details before scheduling
              </p>
            </div>
            <div className="px-2 py-1 rounded-md bg-amber-100 border border-amber-200 text-[10px] font-bold text-amber-700 uppercase tracking-widest">
              Action Required
            </div>
          </div>

          <div className="bg-slate-50 p-4 rounded-xl border border-slate-100 space-y-3">
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1">Appointment Slot</p>
              <p className="text-sm font-black text-slate-900">{pendingRevisit.windowLabel}</p>
            </div>
            {pendingRevisit.notes && (
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1">Technician Notes</p>
                <p className="text-xs font-medium text-slate-700 italic">"{pendingRevisit.notes}"</p>
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 pt-2">
            <button
              onClick={() => confirmRevisit(true)}
              disabled={isConfirming}
              className="flex-1 flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold py-2.5 rounded-xl transition-all shadow-md active:scale-95"
            >
              <Check className="h-4 w-4" />
              <span>{isConfirming ? 'Booking...' : 'Confirm Revisit'}</span>
            </button>
            <button
              onClick={() => confirmRevisit(false)}
              disabled={isConfirming}
              className="flex items-center justify-center gap-2 bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold py-2.5 px-6 rounded-xl transition-all active:scale-95"
            >
              <X className="h-4 w-4" />
              <span>Cancel</span>
            </button>
          </div>
        </div>
      )}

      {/* Live conversation transcript */}
      <div className="space-y-2 relative z-10">
        <div className="flex items-center justify-between gap-2 px-1">
          <h3 className="text-xs font-bold uppercase tracking-widest text-emerald-900/60">
            Conversation History
            {transcript.length > 0 && (
              <span className="ml-2 tabular-nums opacity-60">
                ({transcript.length})
              </span>
            )}
          </h3>
          {transcript.length > 0 && (
            <button
              type="button"
              onClick={clearTranscript}
              className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold text-emerald-700 hover:bg-white/50 transition-colors"
            >
              <Trash2 className="h-3 w-3" />
              <span>Reset</span>
            </button>
          )}
        </div>

        <div
          aria-live="polite"
          className="h-[220px] overflow-y-auto rounded-xl border border-[#D5E5D3] bg-white/40 p-4 space-y-3 custom-scrollbar"
        >
          {transcript.length === 0 ? (
            <div className="flex h-full flex-col justify-center text-center space-y-4 px-4 opacity-60">
              <div className="w-12 h-12 bg-emerald-100 rounded-full flex items-center justify-center mx-auto">
                 <Mic className="h-5 w-5 text-emerald-600" />
              </div>
              <div className="space-y-1">
                <p className="text-xs font-bold text-emerald-900">
                   Voice Assistant Ready
                </p>
                <p className="text-[11px] text-emerald-800 leading-relaxed font-medium">
                   Describe observations or ask to check depot stock hands-free.
                </p>
              </div>
            </div>
          ) : (
            <>
              {transcript.map((turn) => {
                const isTechnician = turn.speaker === 'technician';
                return (
                  <div
                    key={turn.id}
                    className={`flex flex-col ${isTechnician ? 'items-end' : 'items-start'} animate-in fade-in slide-in-from-bottom-1 duration-300`}
                  >
                    <div
                      className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-xs shadow-xs border ${
                        isTechnician
                          ? 'bg-tab-selected-bg text-white border-emerald-600/20 rounded-tr-none'
                          : 'bg-white text-emerald-950 border-[#D5E5D3] rounded-tl-none'
                      }`}
                    >
                      <div className="mb-1 flex items-center justify-between gap-3 text-[10px] font-bold uppercase tracking-tighter opacity-70">
                        <span>{isTechnician ? 'Technician' : 'FixFlow AI'}</span>
                        <time className="font-mono tabular-nums">
                          {formatDateTime(turn.timestampIso).split('·')[1]}
                        </time>
                      </div>
                      <p className="leading-relaxed font-medium">{turn.text}</p>
                    </div>
                  </div>
                );
              })}
              <div ref={transcriptEndRef} />
            </>
          )}
        </div>
      </div>

      {/* Compact Secondary Fallback Footer */}
      <div className="flex items-center justify-between gap-3 border-t border-emerald-600/10 pt-4 relative z-10">
        <p className="text-[10px] font-medium text-emerald-900/60 uppercase tracking-tight">
          Safe & verified interactions
        </p>
        <button 
          onClick={onOpenManualReport}
          className="flex items-center gap-2 text-xs font-bold text-emerald-700 hover:text-emerald-900 px-3 py-1 rounded-lg hover:bg-white/40 transition-all"
        >
          <ClipboardPlus className="h-3.5 w-3.5" />
          <span>Manual Visit Form</span>
        </button>
      </div>
    </section>
  );
}
