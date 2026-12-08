import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  MessageSquareQuote,
} from 'lucide-react';
import { useState } from 'react';
import type { GuidedDiagnosisStep } from '@/src/utils/technicianWorkflow';

export type DiagnosisCheckState = 'pending' | 'verified' | 'fault_found';

interface GuidedDiagnosisPanelProps {
  applianceSummary: string;
  steps: GuidedDiagnosisStep[];
  stepStates: Record<string, DiagnosisCheckState>;
  onCycleStepState: (stepId: string, nextState: DiagnosisCheckState) => void;
  isVoiceActive: boolean;
}

export function GuidedDiagnosisPanel({
  applianceSummary,
  steps,
  stepStates,
  onCycleStepState,
  isVoiceActive,
}: GuidedDiagnosisPanelProps) {
  const [showAllSteps, setShowAllSteps] = useState(false);
  const [promptLanguage, setPromptLanguage] = useState<'en' | 'hi'>('en');

  const completedSteps = steps.filter(
    (step) => stepStates[step.id] === 'verified' || stepStates[step.id] === 'fault_found',
  ).length;
  const faultCount = steps.filter((step) => stepStates[step.id] === 'fault_found').length;

  // In compact mode, focus on the first pending step (or the last step if all checked)
  const activeStep =
    steps.find((step) => (stepStates[step.id] ?? 'pending') === 'pending') ?? steps[steps.length - 1];
  const visibleSteps = showAllSteps ? steps : activeStep ? [activeStep] : [];

  return (
    <div className="border-t border-slate-200 pt-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
          <span className="font-semibold text-slate-900">Guided fault diagnosis</span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span className="text-slate-600 tabular-nums">
            {completedSteps}/{steps.length} checked
            {faultCount > 0 ? ` · ${faultCount} fault` : ''}
          </span>
          <span aria-hidden="true" className="hidden sm:inline text-slate-300">·</span>
          <span className="hidden sm:inline text-slate-500 truncate max-w-[220px]">
            {applianceSummary}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label="Spoken prompt language"
            className="flex items-center gap-0.5 rounded-md bg-slate-100 p-0.5"
          >
            <button
              type="button"
              onClick={() => setPromptLanguage('en')}
              className={`min-h-[26px] rounded-sm px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                promptLanguage === 'en'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              EN
            </button>
            <button
              type="button"
              onClick={() => setPromptLanguage('hi')}
              className={`min-h-[26px] rounded-sm px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                promptLanguage === 'hi'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              HI
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowAllSteps((prev) => !prev)}
            aria-expanded={showAllSteps}
            className="inline-flex min-h-[28px] items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap transition-colors"
          >
            <span>{showAllSteps ? 'Compact view' : `All ${steps.length} steps`}</span>
            {showAllSteps ? (
              <ChevronUp className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      <ol className="divide-y divide-slate-100">
        {visibleSteps.map((step) => {
          const state = stepStates[step.id] ?? 'pending';
          const cue = promptLanguage === 'hi' ? step.voicePromptHi : step.voicePromptEn;

          return (
            <li key={step.id} className="py-2.5 first:pt-1 last:pb-0 space-y-2">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-mono text-[11px] font-medium text-slate-400 tabular-nums shrink-0">
                      0{step.stepNumber}/{steps.length}
                    </span>
                    <h4 className="text-xs font-semibold text-slate-900">{step.title}</h4>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-600 leading-snug">
                    {step.checkInstruction}
                  </p>
                </div>

                <div
                  role="group"
                  aria-label={`Result for step ${step.stepNumber}`}
                  className="flex items-center gap-1 shrink-0"
                >
                  <button
                    type="button"
                    onClick={() =>
                      onCycleStepState(step.id, state === 'verified' ? 'pending' : 'verified')
                    }
                    className={`inline-flex min-h-[32px] sm:min-h-[28px] items-center gap-1 rounded-md border px-2 text-xs font-medium whitespace-nowrap transition-colors ${
                      state === 'verified'
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    {state === 'verified' ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <Circle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>OK</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onCycleStepState(
                        step.id,
                        state === 'fault_found' ? 'pending' : 'fault_found',
                      )
                    }
                    className={`inline-flex min-h-[32px] sm:min-h-[28px] items-center gap-1 rounded-md border px-2 text-xs font-medium whitespace-nowrap transition-colors ${
                      state === 'fault_found'
                        ? 'border-amber-300 bg-amber-50 text-amber-900'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Fault</span>
                  </button>
                </div>
              </div>

              {showAllSteps && (
                <div className="grid gap-1 text-[11px] text-slate-500 sm:grid-cols-2">
                  <p>
                    <span className="font-medium text-slate-700">Normal: </span>
                    {step.expectedNormal}
                  </p>
                  <p>
                    <span className="font-medium text-slate-700">Fault: </span>
                    {step.faultIndicator}
                  </p>
                </div>
              )}

              <div className="flex items-start gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700">
                <MessageSquareQuote
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-700"
                  aria-hidden="true"
                />
                <p className="leading-snug">
                  <span className="font-medium text-slate-900">
                    {isVoiceActive ? 'Say now: ' : 'Voice cue: '}
                  </span>
                  “{cue}”
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
