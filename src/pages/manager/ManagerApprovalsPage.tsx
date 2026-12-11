import { RefreshCw, ClipboardCheck, Search } from 'lucide-react';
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
import { formatInr } from '@/src/utils/format';

type ApprovalFilter = 'ALL' | PurchaseRequestStatus;

export function ManagerApprovalsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [filter, setFilter] = useState<ApprovalFilter>('PENDING_APPROVAL');
  const [searchQuery, setSearchQuery] = useState('');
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

  // Only widen the tab filter when a deep-linked ?selected= ID changes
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
        label: 'In Review',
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
      { value: 'ALL', label: 'All History' },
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
  }

  function handleDecisionComplete(result: DecidePurchaseRequestResult) {
    setLastDecision(result);
    setSearchParams({}, { replace: true });
    reload();
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="Procurement Control"
        description="Verify spare-part requests and approve technician procurement orders."
        action={
          <Button
            variant="secondary"
            size="sm"
            onClick={handleRefresh}
            disabled={status === 'loading'}
            className="bg-white"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${status === 'loading' ? 'animate-spin' : ''}`} />
            <span>Sync Requests</span>
          </Button>
        }
      />

      {lastDecision && status === 'success' && (
        <FeedbackBanner
          tone="success"
          title={`Order Processed`}
          description={`Purchase request ${lastDecision.purchaseRequest.id} has been ${lastDecision.purchaseRequest.status.toLowerCase()}.`}
        />
      )}

      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between bg-card-bg p-4 rounded-2xl border border-border-base shadow-sm">
        <div className="flex items-center gap-3">
           <div className="p-2 bg-emerald-50 rounded-lg text-emerald-600">
              <ClipboardCheck className="h-4 w-4" />
           </div>
           <SegmentedControl
            options={filterOptions}
            value={filter}
            onChange={setFilter}
            ariaLabel="Filter requests"
          />
        </div>
        <div className="flex-1 max-w-sm">
           <div className="relative group">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-300 group-focus-within:text-emerald-500 transition-colors z-10" />
              <SearchInput
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder="Search parts or SKUs..."
                ariaLabel="Search purchase requests"
                className="w-full"
              />
           </div>
        </div>
      </div>

      {status === 'loading' && <LoadingSkeleton rows={4} variant="table" />}

      {status === 'error' && (
        <ErrorState
          title="Procurement Sync Error"
          message={error ?? 'An unexpected error occurred.'}
          onRetry={reload}
        />
      )}

      {status === 'success' && filteredRequests.length === 0 && (
        <EmptyState
          title="No Requests Pending"
          description="Try switching filters or clearing your search."
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setFilter('ALL');
                setSearchQuery('');
              }}
              className="bg-white font-bold"
            >
              Reset view
            </Button>
          }
        />
      )}

      {status === 'success' && filteredRequests.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-border-base bg-card-bg shadow-md">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-sm font-medium">
              <thead className="border-b border-border-base bg-panel-bg text-[10px] font-black uppercase tracking-widest text-slate-400">
                <tr>
                  <th className="px-6 py-4">Reference</th>
                  <th className="px-4 py-4">Component Details</th>
                  <th className="px-4 py-4">Technician</th>
                  <th className="px-4 py-4 text-center">OEM Match</th>
                  <th className="px-4 py-4">Status</th>
                  <th className="px-6 py-4 text-right">Estimate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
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
                    className="cursor-pointer hover:bg-emerald-50/20 focus-visible:bg-emerald-50/20 transition-colors group"
                  >
                    <td className="px-6 py-5 whitespace-nowrap">
                      <p className="font-mono text-xs font-bold text-slate-900">{item.id}</p>
                      <p className="font-mono text-[10px] text-slate-400 font-bold uppercase mt-0.5">{item.jobId}</p>
                    </td>
                    <td className="px-4 py-5">
                      <p className="font-bold text-slate-900 group-hover:text-primary-emerald transition-colors">{item.partName}</p>
                      <p className="text-[10px] text-slate-400 font-bold mt-0.5">
                        <span className="font-mono">{item.partId}</span> · Order qty{' '}
                        {item.shortageQuantity}
                      </p>
                    </td>
                    <td className="px-4 py-5 whitespace-nowrap text-slate-600">
                      {item.requestedByTechnicianName}
                    </td>
                    <td className="px-4 py-5 text-center whitespace-nowrap">
                      <span
                        className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full border ${
                          item.compatibilityVerified
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-100'
                            : 'bg-red-50 text-red-700 border-red-100'
                        }`}
                      >
                        {item.compatibilityVerified ? 'Verified' : 'Manual'}
                      </span>
                    </td>
                    <td className="px-4 py-5 whitespace-nowrap">
                      <PurchaseStatusText status={item.status} />
                    </td>
                    <td className="px-6 py-5 text-right font-mono text-base font-black text-slate-900 tabular-nums whitespace-nowrap">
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
