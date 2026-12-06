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
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <div className="h-4 w-32 rounded bg-slate-200" />
          <div className="h-6 w-2/3 rounded bg-slate-200" />
          <div className="h-4 w-full rounded bg-slate-100" />
        </div>
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="h-4 w-40 rounded bg-slate-200" />
            <div className="h-16 w-full rounded bg-slate-100" />
            <div className="h-16 w-full rounded bg-slate-100" />
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <div className="h-4 w-36 rounded bg-slate-200" />
            <div className="h-24 w-full rounded bg-slate-100" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="overflow-hidden rounded-xl border border-slate-200 bg-white divide-y divide-slate-100"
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
    <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white px-6 py-12 text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-500">
        <Inbox className="h-5 w-5" aria-hidden="true" />
      </div>
      <h2 className="mt-4 text-base font-semibold text-slate-900">{title}</h2>
      <p className="mt-1 max-w-md text-sm text-slate-600">{description}</p>
      {action && <div className="mt-5">{action}</div>}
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
      className="flex flex-col items-center justify-center rounded-xl border border-red-200 bg-white px-6 py-12 text-center"
    >
      <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-red-200 bg-red-50 text-red-700">
        <AlertCircle className="h-5 w-5" aria-hidden="true" />
      </div>
      <h2 className="mt-4 text-base font-semibold text-slate-900">{title}</h2>
      <p className="mt-1 max-w-md text-sm text-slate-600">{message}</p>
      {(onRetry || secondaryAction) && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          {onRetry && (
            <Button variant="secondary" onClick={onRetry}>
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
  info: 'border-slate-200 bg-slate-100/70 text-slate-800',
  success: 'border-emerald-200 bg-emerald-50/70 text-emerald-950',
  warning: 'border-amber-200 bg-amber-50/70 text-amber-950',
  error: 'border-red-200 bg-red-50/70 text-red-950',
};

const BANNER_ICON_STYLES: Record<BannerTone, string> = {
  info: 'text-blue-700',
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
      className={`flex flex-col gap-3 rounded-xl border px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between ${BANNER_STYLES[tone]}`}
    >
      <div className="flex items-start gap-3 min-w-0">
        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${BANNER_ICON_STYLES[tone]}`} aria-hidden="true" />
        <div className="min-w-0 text-sm">
          <p className="font-medium leading-snug">{title}</p>
          {description && <p className="mt-0.5 text-xs text-slate-600 leading-relaxed">{description}</p>}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
