import type { AuditLogEntry } from '@/src/types/domain';
import { formatAuditOutcome, formatDateTime } from '@/src/utils/format';

interface AuditTimelineProps {
  entries: AuditLogEntry[];
}

export function AuditTimeline({ entries }: AuditTimelineProps) {
  if (entries.length === 0) {
    return (
      <p className="text-sm text-slate-500">
        No audit events recorded for this job yet.
      </p>
    );
  }

  return (
    <ol className="divide-y divide-slate-100">
      {entries.map((entry) => (
        <li key={entry.id} className="py-3 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
              <span className="font-mono font-medium text-slate-800">{entry.action}</span>
              {entry.visitReportId && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-700">{entry.visitReportId}</span>
                </>
              )}
              {entry.purchaseRequestId && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-700">{entry.purchaseRequestId}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>{entry.actorName}</span>
              <span aria-hidden="true">·</span>
              <span>{formatAuditOutcome(entry.outcome)}</span>
            </div>
            <time className="font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap">
              {formatDateTime(entry.timestampIso)}
            </time>
          </div>
          <p className="mt-1 text-sm text-slate-700 leading-relaxed">{entry.summary}</p>
        </li>
      ))}
    </ol>
  );
}
