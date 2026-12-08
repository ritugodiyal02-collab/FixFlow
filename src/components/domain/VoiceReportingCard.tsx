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
import {
  GuidedDiagnosisPanel,
  type DiagnosisCheckState,
} from '@/src/components/domain/GuidedDiagnosisPanel';
import { Button } from '@/src/components/ui/Button';
import type {
  GeminiLiveSessionState,
  VoiceActivityState,
} from '@/src/hooks/useGeminiLiveSession';
import type { ServiceJob } from '@/src/types/domain';
import type { GuidedDiagnosisStep } from '@/src/utils/technicianWorkflow';
import { formatDateTime } from '@/src/utils/format';

interface VoiceReportingCardProps {
  job: ServiceJob;
  liveSession: GeminiLiveSessionState;
  diagnosisSteps: GuidedDiagnosisStep[];
  diagnosisStates: Record<string, DiagnosisCheckState>;
  onUpdateDiagnosisState: (stepId: string, nextState: DiagnosisCheckState) => void;
  onOpenManualReport: () => void;
}

export const VOICE_STATE_DISPLAY: Record<
  VoiceActivityState,
  { label: string; toneClass: string; showLiveDot: boolean }
> = {
  disconnected: {
    label: 'Disconnected',
    toneClass: 'text-slate-600',
    showLiveDot: false,
  },
  connecting: {
    label: 'Connecting',
    toneClass: 'text-blue-700',
    showLiveDot: false,
  },
  listening: {
    label: 'Listening',
    toneClass: 'text-emerald-700',
    showLiveDot: true,
  },
  speaking: {
    label: 'AI speaking',
    toneClass: 'text-blue-700',
    showLiveDot: true,
  },
  muted: {
    label: 'Mic muted',
    toneClass: 'text-amber-700',
    showLiveDot: false,
  },
  awaiting_confirmation: {
    label: 'Confirm on screen',
    toneClass: 'text-amber-700',
    showLiveDot: false,
  },
  error: {
    label: 'Connection error',
    toneClass: 'text-red-700',
    showLiveDot: false,
  },
};

export function VoiceStateIcon({ state }: { state: VoiceActivityState }) {
  const iconClass = 'h-4 w-4 shrink-0';
  switch (state) {
    case 'connecting':
      return <Loader2 className={`${iconClass} animate-spin`} aria-hidden="true" />;
    case 'listening':
      return <Mic className={iconClass} aria-hidden="true" />;
    case 'speaking':
      return <Volume2 className={iconClass} aria-hidden="true" />;
    case 'muted':
      return <MicOff className={iconClass} aria-hidden="true" />;
    case 'awaiting_confirmation':
      return <ClipboardCheck className={iconClass} aria-hidden="true" />;
    case 'error':
      return <AlertCircle className={iconClass} aria-hidden="true" />;
    case 'disconnected':
      return <WifiOff className={iconClass} aria-hidden="true" />;
  }
}

export function VoiceReportingCard({
  job,
  liveSession,
  diagnosisSteps,
  diagnosisStates,
  onUpdateDiagnosisState,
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
      aria-label="Gemini Live voice assistant"
      className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3.5"
    >
      {/* Unified Header + Primary Voice Control Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition-colors ${
              voiceState === 'listening'
                ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                : voiceState === 'speaking'
                  ? 'border-blue-300 bg-blue-50 text-blue-700'
                  : voiceState === 'connecting'
                    ? 'border-blue-200 bg-slate-50 text-blue-700'
                    : voiceState === 'error'
                      ? 'border-red-200 bg-red-50 text-red-700'
                      : 'border-slate-200 bg-slate-50 text-slate-600'
            }`}
          >
            <VoiceStateIcon state={voiceState} />
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <h2 className="text-base font-semibold tracking-tight text-slate-900">
                Gemini Live Assistant
              </h2>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span
                aria-live="polite"
                className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${stateDisplay.toneClass}`}
              >
                {stateDisplay.showLiveDot && (
                  <span
                    className={`h-2 w-2 rounded-full ${
                      voiceState === 'speaking' ? 'bg-blue-600' : 'bg-emerald-600'
                    }`}
                    aria-hidden="true"
                  />
                )}
                <span>{stateDisplay.label}</span>
              </span>
            </div>

            <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
              <span className="truncate max-w-[230px]">{statusMessage}</span>
              <span aria-hidden="true">·</span>
              <span>Hindi / English</span>
              <span aria-hidden="true">·</span>
              <div
                aria-label="Microphone audio input level"
                className="inline-flex h-3 items-end gap-0.5"
              >
                {meterBars.map((threshold, index) => {
                  const active =
                    voiceState === 'listening' && micLevel >= threshold * 0.45;
                  const speakingBar = voiceState === 'speaking';
                  const heightClass = active
                    ? micLevel * threshold > 0.45
                      ? 'h-3'
                      : micLevel * threshold > 0.25
                        ? 'h-2.5'
                        : 'h-2'
                    : speakingBar
                      ? threshold >= 0.68
                        ? 'h-3'
                        : threshold >= 0.34
                          ? 'h-2'
                          : 'h-1.5'
                      : 'h-1';
                  return (
                    <span
                      key={index}
                      className={`w-1 rounded-xs transition-opacity duration-100 ${heightClass} ${
                        active
                          ? 'bg-emerald-600'
                          : speakingBar
                            ? 'bg-blue-600/70'
                            : 'bg-slate-300'
                      }`}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isRunning ? (
            <Button
              variant="primary"
              size="md"
              onClick={() => void startSession()}
              disabled={!canStartSession}
              className="w-full sm:w-auto"
            >
              <Mic className="h-4 w-4" aria-hidden="true" />
              <span>Start Gemini Live</span>
            </Button>
          ) : (
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={toggleMute}
                disabled={connectionState !== 'connected' || Boolean(pendingReport || pendingAction)}
                aria-pressed={isMuted}
              >
                {isMuted ? (
                  <>
                    <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Unmute</span>
                  </>
                ) : (
                  <>
                    <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Mute</span>
                  </>
                )}
              </Button>
              <Button variant="secondary" size="sm" onClick={stopSession}>
                <PhoneOff className="h-3.5 w-3.5 text-red-700" aria-hidden="true" />
                <span>End</span>
              </Button>
            </>
          )}
        </div>
      </div>

      {!isBackendMode && (
        <p className="rounded-lg border border-amber-200/80 bg-amber-50/60 px-3 py-2 text-xs text-amber-900 leading-snug">
          Live voice requires backend mode (<span className="font-mono">VITE_DATA_SOURCE=backend</span>).
          Guided diagnosis, workflow status, and manual visit reporting remain active.
        </p>
      )}

      {errorMessage && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50/70 px-3 py-2 text-xs text-red-700 leading-snug"
        >
          {errorMessage}
        </p>
      )}

      {savedMessage && (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800 leading-snug"
        >
          {savedMessage}
        </p>
      )}

      {/* Inline Confirmation: Staged Visit Report */}
      {pendingReport && (
        <div
          aria-label="Review extracted visit report"
          className="rounded-xl border border-amber-300 bg-amber-50/40 p-3.5 space-y-3"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Confirm voice visit report before saving
              </h3>
              <p className="text-xs text-slate-600">
                {pendingReport.technician} · {job.id} · Mic paused during review
              </p>
            </div>
            <span className="text-xs font-medium text-amber-800 whitespace-nowrap">
              Action required
            </span>
          </div>

          <dl className="grid gap-2 border-t border-amber-200/70 pt-2.5 text-xs sm:grid-cols-2">
            <div>
              <dt className="font-medium text-slate-500">Outcome</dt>
              <dd className="font-medium text-slate-900">{pendingReport.report.outcome}</dd>
            </div>
            <div>
              <dt className="font-medium text-slate-500">Visit time</dt>
              <dd className="font-mono text-slate-900 tabular-nums">
                {formatDateTime(pendingReport.report.visitDateTimeIso)}
              </dd>
            </div>
            <div>
              <dt className="font-medium text-slate-500">Work performed</dt>
              <dd className="text-slate-900 leading-snug">{pendingReport.report.workPerformed}</dd>
            </div>
            <div>
              <dt className="font-medium text-slate-500">Observations</dt>
              <dd className="text-slate-900 leading-snug">{pendingReport.report.observations}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="font-medium text-slate-500">Diagnosis</dt>
              <dd className="text-slate-900 leading-snug">{pendingReport.report.diagnosis}</dd>
            </div>
            {pendingReport.report.incompleteReason && (
              <div className="sm:col-span-2">
                <dt className="font-medium text-slate-500">Incomplete reason</dt>
                <dd className="text-slate-900 leading-snug">
                  {pendingReport.report.incompleteReason}
                </dd>
              </div>
            )}
            {pendingReport.report.requiredPartName && (
              <div className="sm:col-span-2">
                <dt className="font-medium text-slate-500">Required spare part</dt>
                <dd className="text-slate-900">
                  {pendingReport.report.requiredPartName}
                  {pendingReport.report.requiredPartSku && (
                    <span className="ml-1 font-mono text-slate-600">
                      ({pendingReport.report.requiredPartSku})
                    </span>
                  )}{' '}
                  · Qty{' '}
                  <span className="font-mono font-medium tabular-nums">
                    {pendingReport.report.requiredQuantity ?? 1}
                  </span>
                </dd>
              </div>
            )}
            {pendingReport.report.additionalNotes && (
              <div className="sm:col-span-2">
                <dt className="font-medium text-slate-500">Notes</dt>
                <dd className="text-slate-800 leading-snug">
                  {pendingReport.report.additionalNotes}
                </dd>
              </div>
            )}
          </dl>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              size="sm"
              onClick={() => confirmReport(true)}
              disabled={isConfirming}
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isConfirming ? 'Saving...' : 'Confirm & save report'}</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => confirmReport(false)}
              disabled={isConfirming}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cancel</span>
            </Button>
          </div>
        </div>
      )}

      {/* Inline Confirmation: Job Completion */}
      {pendingAction && (
        <div
          aria-label="Confirm job completion"
          className="rounded-xl border border-amber-300 bg-amber-50/40 p-3.5 space-y-2.5"
        >
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Confirm job completion</h3>
            <p className="text-xs text-slate-700">
              <span className="font-mono font-medium">{pendingAction.jobId}</span> ·{' '}
              {pendingAction.summary}
            </p>
            <p className="mt-0.5 text-xs text-slate-600">{pendingAction.message}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              size="sm"
              onClick={() => confirmAction(true)}
              disabled={isConfirming}
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isConfirming ? 'Updating...' : 'Confirm completion'}</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => confirmAction(false)}
              disabled={isConfirming}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cancel</span>
            </Button>
          </div>
        </div>
      )}

      {/* Live Conversation Transcript (compact fixed viewport so everything fits above the fold) */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-slate-700">
            Live conversation transcript
            {transcript.length > 0 && (
              <span className="ml-1.5 font-mono font-normal text-slate-500 tabular-nums">
                ({transcript.length} {transcript.length === 1 ? 'turn' : 'turns'})
              </span>
            )}
          </h3>
          {transcript.length > 0 && (
            <button
              type="button"
              onClick={clearTranscript}
              className="inline-flex min-h-[26px] items-center gap-1 rounded-md px-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 whitespace-nowrap transition-colors"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
              <span>Clear</span>
            </button>
          )}
        </div>

        <div
          aria-live="polite"
          aria-label="Live conversation transcript"
          className="h-[195px] sm:h-[220px] overflow-y-auto rounded-lg border border-slate-200 bg-slate-50/40 p-3 space-y-2.5"
        >
          {transcript.length === 0 ? (
            <div className="flex h-full flex-col justify-center space-y-2 text-xs text-slate-600">
              <p className="font-medium text-slate-800">
                {isRunning
                  ? 'Listening — speak naturally in Hindi or English.'
                  : 'Start Gemini Live to troubleshoot, check depot stock, and log your visit hands-free.'}
              </p>
              <ul className="space-y-1 text-slate-600">
                <li>
                  · Describe findings on <span className="font-medium text-slate-800">{applianceSummary}</span> for guided fault isolation.
                </li>
                <li>
                  · Ask <span className="font-medium text-slate-800">“Check stock for this part”</span> or{' '}
                  <span className="font-medium text-slate-800">“Create a purchase request”</span>.
                </li>
                <li>
                  · Say <span className="font-medium text-slate-800">“Prepare my visit report”</span> to review and save in one tap.
                </li>
              </ul>
            </div>
          ) : (
            <>
              {transcript.map((turn) => {
                const isTechnician = turn.speaker === 'technician';
                return (
                  <div
                    key={turn.id}
                    className={`flex flex-col ${isTechnician ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[90%] rounded-lg border px-3 py-2 text-xs leading-relaxed ${
                        isTechnician
                          ? 'border-blue-200 bg-blue-50/75 text-slate-900'
                          : 'border-slate-200 bg-white text-slate-800'
                      }`}
                    >
                      <div className="mb-0.5 flex items-center justify-between gap-3 text-[11px]">
                        <span
                          className={`font-semibold ${
                            isTechnician ? 'text-blue-800' : 'text-slate-700'
                          }`}
                        >
                          {isTechnician ? 'You' : 'FixFlow AI'}
                        </span>
                        <time className="font-mono text-slate-400 tabular-nums whitespace-nowrap">
                          {formatDateTime(turn.timestampIso)}
                        </time>
                      </div>
                      <p className="whitespace-pre-wrap">{turn.text}</p>
                    </div>
                  </div>
                );
              })}
              <div ref={transcriptEndRef} />
            </>
          )}
        </div>
      </div>

      {/* Compact Guided Fault Diagnosis */}
      <GuidedDiagnosisPanel
        applianceSummary={applianceSummary}
        steps={diagnosisSteps}
        stepStates={diagnosisStates}
        onCycleStepState={onUpdateDiagnosisState}
        isVoiceActive={voiceState === 'listening' || voiceState === 'speaking'}
      />

      {/* Compact Secondary Fallback Footer */}
      <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-2.5">
        <p className="text-[11px] text-slate-500">
          Mutations require explicit on-screen confirmation. Need to type instead?
        </p>
        <Button variant="ghost" size="sm" onClick={onOpenManualReport}>
          <ClipboardPlus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Manual visit report</span>
        </Button>
      </div>
    </section>
  );
}
