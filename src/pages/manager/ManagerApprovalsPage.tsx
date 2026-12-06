import { RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PurchaseRequestDrawer } from '@/src/components/domain/PurchaseRequestDrawer';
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
import { PurchaseStatusText } from '@/src/components/ui/StatusText';
import { useAsyncResource } from '@/src/hooks/useAsyncResource';
import { dataServices } from '@/src/services';
import type { DecidePurchaseRequestResult, PurchaseRequestStatus } from '@/src/types/domain';
import { formatCurrentTime, formatInr, formatJobStatus } from '@/src/utils/format';

type ApprovalFilter = 'ALL' | PurchaseRequestStatus;

export function ManagerApprovalsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [filter, setFilter] = useState<ApprovalFilter>('PENDING_APPROVAL');
  const [searchQuery, setSearchQuery] = useState('');
  const [lastRefreshed, setLastRefreshed] = useState<string | null>(null);
  const [lastDecision, setLastDecision] = useState<DecidePurchaseRequestResult | null>(null);

  const selectedId = searchParams.get('selected');

  const { status, data: requests, error, reload } = useAsyncResource(
    (signal) => dataServices.approvals.listPurchaseRequests({ signal }),
    [],
  );

  const selectedRequest = useMemo(() => {
    if (!selectedId || !requests) {
      return null;
    }
    return requests.find((item) => item.id === selectedId) ?? null;
  }, [selectedId, requests]);

  // Only widen the tab filter when a deep-linked ?selected= ID changes, never fighting user tab clicks.
  useEffect(() => {
    if (!selectedId || !requests) {
      return;
    }
    const found = requests.find((item) => item.id === selectedId);
    if (found) {
      setFilter((current) => (current !== 'ALL' && found.status !== current ? 'ALL' : current));
    }
  }, [selectedId, requests]);

  const filterOptions = useMemo<SegmentedOption<ApprovalFilter>[]>(() => {
    const list = requests ?? [];
    return [
      {
        value: 'PENDING_APPROVAL',
        label: 'Pending',
        count: list.filter((item) => item.status === 'PENDING_APPROVAL').length,
      },
      {
        value: 'APPROVED',
        label: 'Approved',
        count: list.filter((item) => item.status === 'APPROVED').length,
      },
      {
        value: 'REJECTED',
        label: 'Rejected',
        count: list.filter((item) => item.status === 'REJECTED').length,
      },
      { value: 'ALL', label: 'All', count: list.length },
    ];
  }, [requests]);

  const filteredRequests = useMemo(() => {
    const list = requests ?? [];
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
        item.partName.toLowerCase().includes(normalized) ||
        item.partSku.toLowerCase().includes(normalized) ||
        item.requestedByTechnicianName.toLowerCase().includes(normalized)
      );
    });
  }, [requests, filter, searchQuery]);

  function handleSelect(requestId: string) {
    setSearchParams({ selected: requestId }, { replace: true });
  }

  function handleCloseDrawer() {
    setSearchParams({}, { replace: true });
  }

  function handleRefresh() {
    setLastDecision(null);
    reload();
    setLastRefreshed(formatCurrentTime());
  }

  function handleDecisionComplete(result: DecidePurchaseRequestResult) {
    setLastRefreshed(null);
    setLastDecision(result);
    setSearchParams({}, { replace: true });
    reload();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Purchase approvals"
        description="Inspect technician spare-part procurement requests, compatibility checks, and synthetic quotes (mock approval workflow pending FastAPI backend integration)."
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

      {lastDecision && status === 'success' && (
        <FeedbackBanner
          tone="success"
          title={`Purchase request ${lastDecision.purchaseRequest.id} ${
            lastDecision.purchaseRequest.status === 'APPROVED' ? 'approved' : 'rejected'
          } by ${lastDecision.purchaseRequest.decidedByManagerName ?? 'Service Manager'}`}
          description={`${
            lastDecision.purchaseRequest.status === 'REJECTED' &&
            lastDecision.purchaseRequest.decisionNote
              ? `Rejection reason: "${lastDecision.purchaseRequest.decisionNote}". `
              : lastDecision.purchaseRequest.decisionNote
                ? `Note: "${lastDecision.purchaseRequest.decisionNote}". `
                : ''
          }Job ${lastDecision.jobDetail.job.id} status is now ${formatJobStatus(
            lastDecision.jobDetail.job.status,
          )}. Updated in the shared in-memory mock approval workflow pending backend integration (no actual purchase or payment executed).`}
        />
      )}

      {lastRefreshed && status === 'success' && (
        <FeedbackBanner
          tone="success"
          title={`Purchase requests refreshed at ${lastRefreshed}`}
          description="Loaded synthetic session records from the separated mock service layer."
        />
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <SegmentedControl
          options={filterOptions}
          value={filter}
          onChange={setFilter}
          ariaLabel="Filter purchase requests by status"
        />
        <SearchInput
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search PR ID, job, SKU, or technician"
          ariaLabel="Search purchase requests"
        />
      </div>

      {status === 'loading' && <LoadingSkeleton rows={4} variant="table" />}

      {status === 'error' && (
        <ErrorState
          title="Could not load purchase requests"
          message={error ?? 'An unexpected error occurred.'}
          onRetry={reload}
        />
      )}

      {status === 'success' && filteredRequests.length === 0 && (
        <EmptyState
          title="No matching purchase requests"
          description="Try switching the status tab or clearing your search query."
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setFilter('ALL');
                setSearchQuery('');
              }}
            >
              Show all requests
            </Button>
          }
        />
      )}

      {status === 'success' && filteredRequests.length > 0 && (
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-5 py-3">Request / Job</th>
                  <th className="px-4 py-3">Spare Part</th>
                  <th className="px-4 py-3">Technician</th>
                  <th className="px-4 py-3">Compatibility</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Estimate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRequests.map((item) => (
                  <tr
                    key={item.id}
                    tabIndex={0}
                    onClick={() => handleSelect(item.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        handleSelect(item.id);
                      }
                    }}
                    className="cursor-pointer hover:bg-slate-50 focus-visible:bg-slate-50 transition-colors"
                  >
                    <td className="px-5 py-3.5 whitespace-nowrap">
                      <p className="font-mono text-xs font-medium text-slate-900">{item.id}</p>
                      <p className="font-mono text-xs text-slate-500">{item.jobId}</p>
                    </td>
                    <td className="px-4 py-3.5">
                      <p className="font-medium text-slate-900">{item.partName}</p>
                      <p className="text-xs text-slate-500 tabular-nums">
                        <span className="font-mono">{item.partId}</span> · Order qty{' '}
                        {item.shortageQuantity} (Req {item.requiredQuantity} · Avail{' '}
                        {item.availableQuantity})
                      </p>
                    </td>
                    <td className="px-4 py-3.5 text-slate-700 whitespace-nowrap">
                      {item.requestedByTechnicianName}
                    </td>
                    <td className="px-4 py-3.5 text-xs whitespace-nowrap">
                      <span
                        className={
                          item.compatibilityVerified
                            ? 'font-medium text-emerald-700'
                            : 'font-medium text-red-700'
                        }
                      >
                        {item.compatibilityVerified ? 'OEM verified' : 'Unverified'}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <PurchaseStatusText status={item.status} />
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono text-sm font-medium text-slate-900 tabular-nums whitespace-nowrap">
                      {formatInr(item.totalAmountInr)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <PurchaseRequestDrawer
        request={selectedRequest}
        onClose={handleCloseDrawer}
        onDecisionComplete={handleDecisionComplete}
      />
    </div>
  );
}
