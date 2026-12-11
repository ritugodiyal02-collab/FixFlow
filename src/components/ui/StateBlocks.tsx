import { AlertCircle, CheckCircle2, Inbox, Info, RefreshCw, AlertTriangle } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/src/components/ui/Button';

interface LoadingSkeletonProps {
  rows?: number;
  variant?: 'list' | 'table' | 'detail';
}

export function LoadingSkeleton({ rows = 4, variant = 'list' }: LoadingSkeletonProps) {
  if (variant === 'detail') {
    return (
      <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Loading details">
        <div className="rounded-xl border border-border-base bg-card-bg p-5 space-y-3 shadow-sm">
          <div className="h-4 w-32 rounded bg-slate-200" />
          <div className="h-6 w-2/3 rounded bg-slate-200" />
          <div className="h-4 w-full rounded bg-slate-100" />
        </div>
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2 rounded-xl border border-border-base bg-card-bg p-5 space-y-4 shadow-sm">
            <div className="h-4 w-40 rounded bg-slate-200" />
            <div className="h-16 w-full rounded bg-slate-100" />
            <div className="h-16 w-full rounded bg-slate-100" />
          </div>
          <div className="rounded-xl border border-border-base bg-card-bg p-5 space-y-3 shadow-sm">
            <div className="h-4 w-36 rounded bg-slate-200" />
            <div className="h-24 w-full rounded bg-slate-100" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="overflow-hidden rounded-xl border border-border-base bg-card-bg divide-y divide-slate-100 shadow-sm"
      aria-busy="true"
      aria-label="Loading records"
    >
      {Array.from({ length: rows }).map((_, index) => (
        <div
          key={index}
          className={`flex items-center justify-between gap-4 px-5 animate-pulse ${
            variant === 'table' ? 'py-3.5' : 'py-4'
          }`}
        >
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-3.5 w-28 rounded bg-slate-200" />
            <div className="h-4 w-3/5 rounded bg-slate-100" />
          </div>
          <div className="h-4 w-24 rounded bg-slate-100 shrink-0" />
        </div>
      ))}
    </div>
  );
}

interface EmptyStateProps {
  title: string;
  description: string;
  action?: ReactNode;
}

export function EmptyState({ title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-border-base bg-card-bg px-6 py-12 text-center shadow-sm">
      <div className="flex h-12 w-12 items-center justify-center rounded-full border border-slate-200 bg-panel-bg text-slate-400">
        <Inbox className="h-6 w-6" aria-hidden="true" />
      </div>
      <h2 className="mt-4 text-base font-bold text-slate-900">{title}</h2>
      <p className="mt-1 max-w-md text-sm text-slate-500 leading-relaxed">{description}</p>
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  secondaryAction?: ReactNode;
}

export function ErrorState({
  title = 'Unable to load records',
  message,
  onRetry,
  secondaryAction,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center rounded-xl border border-red-200 bg-error-highlight p-8 text-center shadow-sm"
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white border border-red-100 text-red-600 shadow-xs mb-4">
        <AlertCircle className="h-6 w-6" aria-hidden="true" />
      </div>
      <h2 className="text-lg font-bold text-red-900">{title}</h2>
      <p className="mt-2 max-w-md text-sm text-red-800/80 leading-relaxed font-medium">{message}</p>
      {(onRetry || secondaryAction) && (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          {onRetry && (
            <Button variant="secondary" onClick={onRetry} className="bg-white">
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Try again</span>
            </Button>
          )}
          {secondaryAction}
        </div>
      )}
    </div>
  );
}

export type BannerTone = 'info' | 'success' | 'warning' | 'error';

interface FeedbackBannerProps {
  tone: BannerTone;
  title: string;
  description?: string;
  action?: ReactNode;
}

const BANNER_STYLES: Record<BannerTone, string> = {
  info: 'border-border-base bg-panel-bg text-slate-800 shadow-xs',
  success: 'border-[#C2E5BA] bg-success-highlight text-emerald-950 shadow-xs',
  warning: 'border-[#F2DCA2] bg-warning-highlight text-amber-950 shadow-xs',
  error: 'border-[#F2C7C7] bg-error-highlight text-red-950 shadow-xs',
};

const BANNER_ICON_STYLES: Record<BannerTone, string> = {
  info: 'text-primary-emerald',
  success: 'text-emerald-700',
  warning: 'text-amber-700',
  error: 'text-red-700',
};

export function FeedbackBanner({ tone, title, description, action }: FeedbackBannerProps) {
  const Icon =
    tone === 'success'
      ? CheckCircle2
      : tone === 'warning'
        ? AlertTriangle
        : tone === 'error'
          ? AlertCircle
          : Info;

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`flex flex-col gap-3 rounded-xl border px-5 py-4 sm:flex-row sm:items-center sm:justify-between ${BANNER_STYLES[tone]}`}
    >
      <div className="flex items-start gap-3.5 min-w-0">
        <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${BANNER_ICON_STYLES[tone]}`} aria-hidden="true" />
        <div className="min-w-0 text-sm">
          <p className="font-bold leading-snug">{title}</p>
          {description && <p className="mt-1 text-xs opacity-80 leading-relaxed font-medium">{description}</p>}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
