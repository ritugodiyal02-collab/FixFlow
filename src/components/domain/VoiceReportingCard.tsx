import { Mic } from 'lucide-react';
import { Button } from '@/src/components/ui/Button';
import { appConfig } from '@/src/config/env';

interface VoiceReportingCardProps {
  jobId: string;
}

/**
 * Voice-reporting entry point prepared for Gemini Live API + Google ADK integration.
 * Intentionally does not simulate speech recognition or fabricate model responses.
 */
export function VoiceReportingCard({ jobId }: VoiceReportingCardProps) {
  return (
    <section
      aria-label="Voice visit reporting"
      className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-500 shrink-0">
          <Mic className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-slate-900">Voice visit reporting</h2>
          <p className="mt-0.5 text-xs font-medium text-amber-700">
            Voice integration coming soon
          </p>
        </div>
      </div>

      <p className="text-xs text-slate-600 leading-relaxed">
        Hands-free Hindi and English visit reporting for{' '}
        <span className="font-mono text-slate-800">{jobId}</span> will connect to the Python +
        FastAPI + Google ADK backend via Gemini Live API in a later phase. Use the structured visit
        report form in the meantime.
      </p>

      <Button variant="secondary" disabled className="w-full">
        <Mic className="h-4 w-4" aria-hidden="true" />
        <span>Voice reporting coming soon</span>
      </Button>

      <dl className="border-t border-slate-100 pt-3 text-xs text-slate-500 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <dt>Target languages</dt>
          <dd className="font-medium text-slate-700">Hindi · English</dd>
        </div>
        <div className="flex items-center justify-between gap-2">
          <dt>Prepared WebSocket</dt>
          <dd className="font-mono truncate max-w-[180px] text-slate-700">
            {appConfig.wsBaseUrl}
          </dd>
        </div>
      </dl>
    </section>
  );
}
