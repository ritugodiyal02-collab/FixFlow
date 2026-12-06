import { RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SlaAlertDrawer } from '@/src/components/domain/SlaAlertDrawer';
import { Button } from '@/src/components/ui/Button';
import { PageHeader } from '@/src/components/ui/PageHeader';
import { SearchInput } from '@/src/components/ui/SearchInput';
import { SegmentedControl, type SegmentedOption } from '@/src/components/ui/SegmentedControl';
import {
  EmptyState,
  ErrorState,
  FeedbackBanner,
  LoadingSkeleton,
} from '@/src/components/ui/StateBlocks';
import { SlaSeverityText, StatusText } from '@/src/components/ui/StatusText';
import { useAsyncResource } from '@/src/hooks/useAsyncResource';
import { dataServices } from '@/src/services';
import type { SlaAlertStatus } from '@/src/types/domain';
import { formatCurrentTime, formatDateTime } from '@/src/utils/format';

type AlertFilter = 'ALL' | SlaAlertStatus;

export function ManagerSlaAlertsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [filter, setFilter] = useState<AlertFilter>('OPEN');
  const [searchQuery, setSearchQuery] = useState('');
  const [lastRefreshed, setLastRefreshed] = useState<string | null>(null);

  const selectedId = searchParams.get('selected');

  const { status, data: alerts, error, reload } = useAsyncResource(
    (signal) => dataServices.slaAlerts.listSlaAlerts({ signal }),
    [],
  );

  const selectedAlert = useMemo(() => {
    if (!selectedId || !alerts) {
      return null;
    }
    return alerts.find((item) => item.id === selectedId) ?? null;
  }, [selectedId, alerts]);

  useEffect(() => {
    if (!selectedId || !alerts) {
      return;
    }
    const found = alerts.find((item) => item.id === selectedId);
    if (found) {
      setFilter((current) => (current !== 'ALL' && found.status !== current ? 'ALL' : current));
    }
  }, [selectedId, alerts]);

  const filterOptions = useMemo<SegmentedOption<AlertFilter>[]>(() => {
    const list = alerts ?? [];
    return [
      {
        value: 'OPEN',
        label: 'Open',
        count: list.filter((item) => item.status === 'OPEN').length,
      },
      {
        value: 'RESOLVED',
        label: 'Resolved',
        count: list.filter((item) => item.status === 'RESOLVED').length,
      },
      { value: 'ALL', label: 'All', count: list.length },
    ];
  }, [alerts]);

  const filteredAlerts = useMemo(() => {
    const list = alerts ?? [];
    const normalized = searchQuery.trim().toLowerCase();

    return list.filter((item) => {
      if (filter !== 'ALL' && item.status !== filter) {
        return false;
      }
      if (!normalized) {
        return true;
      }
      return (
        item.id.toLowerCase().includes(normalized) ||
        item.jobId.toLowerCase().includes(normalized) ||
        item.jobTitle.toLowerCase().includes(normalized) ||
        item.technicianName.toLowerCase().includes(normalized) ||
        item.delayReason.toLowerCase().includes(normalized)
      );
    });
  }, [alerts, filter, searchQuery]);

  function handleSelect(alertId: string) {
    setSearchParams({ selected: alertId }, { replace: true });
  }

  function handleClose() {
    setSearchParams({}, { replace: true });
  }

  function handleRefresh() {
    reload();
    setLastRefreshed(formatCurrentTime());
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="SLA alerts"
        description="Proactive monitoring for service jobs approaching or exceeding committed deadlines."
        action={
          <Button
            variant="secondary"
            size="sm"
            onClick={handleRefresh}
            disabled={status === 'loading'}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Refresh</span>
          </Button>
        }
      />

      {lastRefreshed && status === 'success' && (
        <FeedbackBanner
          tone="success"
          title={`SLA alerts refreshed at ${lastRefreshed}`}
          description="Loaded synthetic records from the separated Phase 1 mock service layer."
        />
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <SegmentedControl
          options={filterOptions}
          value={filter}
          onChange={setFilter}
          ariaLabel="Filter SLA alerts"
        />
        <SearchInput
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search alert, job ID, or delay reason"
          ariaLabel="Search SLA alerts"
        />
      </div>

      {status === 'loading' && <LoadingSkeleton rows={3} variant="table" />}

      {status === 'error' && (
        <ErrorState
          title="Could not load SLA alerts"
          message={error ?? 'An unexpected error occurred.'}
          onRetry={reload}
        />
      )}

      {status === 'success' && filteredAlerts.length === 0 && (
        <EmptyState
          title="No SLA alerts in this view"
          description="No open or resolved SLA alerts match your current filter."
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setFilter('ALL');
                setSearchQuery('');
              }}
            >
              Show all alerts
            </Button>
          }
        />
      )}

      {status === 'success' && filteredAlerts.length > 0 && (
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white divide-y divide-slate-200">
          {filteredAlerts.map((alert) => (
            <button
              key={alert.id}
              type="button"
              onClick={() => handleSelect(alert.id)}
              className="w-full text-left px-5 py-4 hover:bg-slate-50 transition-colors"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
                    <span className="font-mono font-medium text-slate-900">{alert.id}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{alert.jobId}</span>
                    <span aria-hidden="true">·</span>
                    {alert.status === 'OPEN' ? (
                      <SlaSeverityText severity={alert.severity} />
                    ) : (
                      <StatusText label="Resolved" tone="success" />
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{alert.technicianName}</span>
                  </div>

                  <h2 className="text-sm font-semibold text-slate-900">{alert.jobTitle}</h2>
                  <p className="text-sm text-slate-600">{alert.delayReason}</p>
                  <p className="text-xs text-slate-500">
                    Recommended action: {alert.recommendedAction}
                  </p>
                </div>

                <div className="text-left sm:text-right shrink-0 space-y-0.5">
                  <p className="font-mono text-xs font-medium text-slate-900 tabular-nums">
                    {alert.status === 'OPEN'
                      ? `${alert.hoursRemaining.toFixed(1)}h to SLA`
                      : 'Closed'}
                  </p>
                  <p className="font-mono text-xs text-slate-500 tabular-nums">
                    Due {formatDateTime(alert.slaDeadlineIso)}
                  </p>
                </div>
              </div>
            </button>
          ))}
        </section>
      )}

      <SlaAlertDrawer alert={selectedAlert} onClose={handleClose} />
    </div>
  );
}
