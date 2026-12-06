import { StatusText, type StatusTone } from '@/src/components/ui/StatusText';
import type { VisitOutcome, VisitReport } from '@/src/types/domain';
import { formatDateTime, formatVisitOutcome } from '@/src/utils/format';

interface VisitHistoryListProps {
  reports: VisitReport[];
  compact?: boolean;
}

function getOutcomeTone(outcome: VisitOutcome): StatusTone {
  switch (outcome) {
    case 'COMPLETED':
      return 'success';
    case 'INCOMPLETE':
      return 'warning';
    case 'FURTHER_DIAGNOSIS_REQUIRED':
      return 'info';
  }
}

export function VisitHistoryList({ reports, compact = false }: VisitHistoryListProps) {
  if (reports.length === 0) {
    return (
      <p className="text-sm text-slate-500">
        No previous visit reports have been recorded for this service job.
      </p>
    );
  }

  return (
    <ol className="divide-y divide-slate-100">
      {reports.map((report) => (
        <li key={report.id} className="py-4 first:pt-0 last:pb-0 space-y-2 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
              <span className="font-mono font-medium text-slate-900">{report.id}</span>
              <span aria-hidden="true">·</span>
              <StatusText
                label={formatVisitOutcome(report.outcome)}
                tone={getOutcomeTone(report.outcome)}
              />
              {!compact && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{report.technicianName}</span>
                </>
              )}
            </div>
            <time className="font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap">
              {formatDateTime(report.visitDateTimeIso)}
            </time>
          </div>

          <div className="space-y-1.5 text-slate-700 leading-relaxed">
            <p>
              <span className="font-medium text-slate-900">Work performed: </span>
              {report.workPerformed}
            </p>
            <p>
              <span className="font-medium text-slate-900">Observations: </span>
              {report.observations}
            </p>
            <p>
              <span className="font-medium text-slate-900">Diagnosis: </span>
              {report.diagnosis}
            </p>
            {report.incompleteReason && (
              <p>
                <span className="font-medium text-slate-900">Incomplete reason: </span>
                {report.incompleteReason}
              </p>
            )}
            {report.requiredPartName && (
              <p className="text-xs text-slate-600 pt-0.5">
                <span className="font-medium text-slate-900">Parts required: </span>
                {report.requiredPartSku && (
                  <span className="font-mono text-slate-800">{report.requiredPartSku} · </span>
                )}
                {report.requiredPartName} · Qty{' '}
                <span className="font-mono font-medium text-slate-900 tabular-nums">
                  {report.requiredQuantity ?? 1}
                </span>
              </p>
            )}
            {report.additionalNotes && !compact && (
              <p className="text-xs text-slate-600">
                <span className="font-medium text-slate-800">Additional notes: </span>
                {report.additionalNotes}
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
