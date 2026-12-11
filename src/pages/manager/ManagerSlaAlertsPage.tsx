import { RefreshCw, Filter } from 'lucide-react';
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
  LoadingSkeleton,
} from '@/src/components/ui/StateBlocks';
import { SlaSeverityText, StatusText } from '@/src/components/ui/StatusText';
import { useAsyncResource } from '@/src/hooks/useAsyncResource';
import { dataServices } from '@/src/services';
import type { SlaAlertStatus } from '@/src/types/domain';
import { formatDateTime } from '@/src/utils/format';

type AlertFilter = 'ALL' | SlaAlertStatus;

export function ManagerSlaAlertsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [filter, setFilter] = useState<AlertFilter>('OPEN');
  const [searchQuery, setSearchQuery] = useState('');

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
        label: 'Active Alerts',
        count: list.filter((item) => item.status === 'OPEN').length,
      },
      {
        value: 'RESOLVED',
        label: 'Resolved',
        count: list.filter((item) => item.status === 'RESOLVED').length,
      },
      { value: 'ALL', label: 'All History' },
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
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="Compliance & SLA"
        description="Monitor service-level agreements and proactive delay alerts."
        action={
          <Button
            variant="secondary"
            size="sm"
            onClick={handleRefresh}
            disabled={status === 'loading'}
            className="bg-white"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${status === 'loading' ? 'animate-spin' : ''}`} />
            <span>Update List</span>
          </Button>
        }
      />

      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between bg-card-bg p-4 rounded-2xl border border-border-base shadow-sm">
        <div className="flex items-center gap-3">
           <div className="p-2 bg-emerald-50 rounded-lg text-emerald-600">
              <Filter className="h-4 w-4" />
           </div>
           <SegmentedControl
            options={filterOptions}
            value={filter}
            onChange={setFilter}
            ariaLabel="Filter SLA alerts"
          />
        </div>
        <div className="flex-1 max-w-sm">
          <SearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search alerts or technicians..."
            ariaLabel="Search SLA alerts"
          />
        </div>
      </div>

      {status === 'loading' && <LoadingSkeleton rows={3} variant="table" />}

      {status === 'error' && (
        <ErrorState
          title="Alert Sync Error"
          message={error ?? 'Could not retrieve SLA records.'}
          onRetry={reload}
        />
      )}

      {status === 'success' && filteredAlerts.length === 0 && (
        <EmptyState
          title="No Alerts Detected"
          description="Service performance is currently within expected SLA boundaries."
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setFilter('ALL');
                setSearchQuery('');
              }}
              className="bg-white font-bold"
            >
              Reset Filters
            </Button>
          }
        />
      )}

      {status === 'success' && filteredAlerts.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-border-base bg-card-bg divide-y divide-slate-50 shadow-md">
          {filteredAlerts.map((alert) => (
            <button
              key={alert.id}
              type="button"
              onClick={() => handleSelect(alert.id)}
              className="w-full text-left px-6 py-5 hover:bg-emerald-50/20 transition-colors group relative"
            >
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-black uppercase tracking-widest text-slate-400">
                    <span className="text-slate-900">{alert.id}</span>
                    <span aria-hidden="true" className="opacity-30">|</span>
                    <span className="font-mono">{alert.jobId}</span>
                    <span aria-hidden="true" className="opacity-30">|</span>
                    {alert.status === 'OPEN' ? (
                      <SlaSeverityText severity={alert.severity} />
                    ) : (
                      <StatusText label="RESOLVED" tone="success" />
                    )}
                    <span aria-hidden="true" className="opacity-30">|</span>
                    <span>{alert.technicianName}</span>
                  </div>

                  <h2 className="text-base font-bold text-slate-900 group-hover:text-primary-emerald transition-colors leading-snug">{alert.jobTitle}</h2>
                  <p className="text-xs text-slate-500 font-medium leading-relaxed">{alert.delayReason}</p>
                  <div className="flex items-center gap-2 mt-1">
                     <span className="text-[10px] font-black text-slate-400 uppercase tracking-tighter">Recommendation:</span>
                     <p className="text-[10px] font-bold text-primary-emerald uppercase tracking-tighter">
                        {alert.recommendedAction}
                     </p>
                  </div>
                </div>

                <div className="text-left sm:text-right shrink-0 space-y-1">
                  <p className={`font-mono text-xs font-black tabular-nums ${alert.status === 'OPEN' ? 'text-red-600' : 'text-slate-400'}`}>
                    {alert.status === 'OPEN'
                      ? `${alert.hoursRemaining.toFixed(1)}H REMAINING`
                      : 'CLOSED'}
                  </p>
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-tighter">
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
