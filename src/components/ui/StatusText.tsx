import {
  AlertCircle,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  XCircle,
} from 'lucide-react';
import type {
  JobStatus,
  PurchaseRequestStatus,
  ServiceJob,
  SlaSeverity,
  StockAvailability,
  VisitOutcome,
} from '@/src/types/domain';
import {
  formatJobStatus,
  formatPurchaseStatus,
  formatSlaSeverity,
  formatStockAvailability,
} from '@/src/utils/format';

export type StatusTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

const TONE_CLASSES: Record<StatusTone, string> = {
  neutral: 'text-slate-600 bg-slate-50 border-slate-200',
  info: 'text-primary-emerald bg-panel-bg border-border-base',
  success: 'text-emerald-800 bg-success-highlight border-[#C2E5BA]',
  warning: 'text-amber-800 bg-warning-highlight border-[#F2DCA2]',
  danger: 'text-red-800 bg-error-highlight border-[#F2C7C7]',
};

function ToneIcon({ tone }: { tone: StatusTone }) {
  const iconClass = 'h-3.5 w-3.5 shrink-0';
  switch (tone) {
    case 'success':
      return <CheckCircle2 className={iconClass} aria-hidden="true" />;
    case 'warning':
      return <AlertTriangle className={iconClass} aria-hidden="true" />;
    case 'danger':
      return <AlertCircle className={iconClass} aria-hidden="true" />;
    case 'info':
      return <CalendarClock className={iconClass} aria-hidden="true" />;
    default:
      return <Clock className={iconClass} aria-hidden="true" />;
  }
}

interface StatusTextProps {
  label: string;
  tone: StatusTone;
  showIcon?: boolean;
  className?: string;
}

/**
 * Boxed semantic status label with icon + text.
 */
export function StatusText({
  label,
  tone,
  showIcon = true,
  className = '',
}: StatusTextProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase tracking-wider whitespace-nowrap ${TONE_CLASSES[tone]} ${className}`}
    >
      {showIcon && <ToneIcon tone={tone} />}
      <span>{label}</span>
    </span>
  );
}

export function getJobStatusTone(status: JobStatus, hasApprovedParts = false): StatusTone {
  switch (status) {
    case 'COMPLETED':
      return 'success';
    case 'REVISIT_SCHEDULED':
    case 'IN_PROGRESS':
      return 'info';
    case 'AWAITING_APPROVAL':
      return 'warning';
    case 'INCOMPLETE_PART_REQUIRED':
      return hasApprovedParts ? 'success' : 'warning';
    case 'ASSIGNED':
      return 'neutral';
    default:
      return 'neutral';
  }
}

export function JobStatusText({
  status,
  job,
  className = '',
}: {
  status?: JobStatus;
  job?: ServiceJob;
  className?: string;
}) {
  const finalStatus = job?.status || status;
  if (!finalStatus) return null;

  const hasApprovedParts = job?.hasApprovedParts || false;
  let label = formatJobStatus(finalStatus);

  if (finalStatus === 'INCOMPLETE_PART_REQUIRED' && hasApprovedParts) {
    label = 'Parts ready · Revisit needed';
  }

  return (
    <StatusText label={label} tone={getJobStatusTone(finalStatus, hasApprovedParts)} className={className} />
  );
}

export function PurchaseStatusText({ status }: { status: PurchaseRequestStatus }) {
  if (status === 'REJECTED') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-[#F2C7C7] bg-error-highlight text-[10px] font-bold uppercase tracking-wider text-red-800 whitespace-nowrap">
        <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{formatPurchaseStatus(status)}</span>
      </span>
    );
  }
  const tone: StatusTone = status === 'APPROVED' ? 'success' : 'warning';
  return <StatusText label={formatPurchaseStatus(status)} tone={tone} />;
}

export function StockStatusText({ availability }: { availability: StockAvailability }) {
  const tone: StatusTone =
    availability === 'IN_STOCK'
      ? 'success'
      : availability === 'LOW_STOCK'
        ? 'warning'
        : 'danger';
  return <StatusText label={formatStockAvailability(availability)} tone={tone} />;
}

export function SlaSeverityText({ severity }: { severity: SlaSeverity }) {
  const tone: StatusTone = severity === 'CRITICAL' ? 'danger' : 'warning';
  return <StatusText label={formatSlaSeverity(severity)} tone={tone} />;
}
