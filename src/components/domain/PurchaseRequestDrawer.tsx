import { Check, X } from 'lucide-react';
import { Button } from '@/src/components/ui/Button';
import { Drawer } from '@/src/components/ui/Drawer';
import { FeedbackBanner } from '@/src/components/ui/StateBlocks';
import { PurchaseStatusText } from '@/src/components/ui/StatusText';
import type { PurchaseRequest } from '@/src/types/domain';
import { formatDateTime, formatInr } from '@/src/utils/format';

interface PurchaseRequestDrawerProps {
  request: PurchaseRequest | null;
  onClose: () => void;
}

export function PurchaseRequestDrawer({ request, onClose }: PurchaseRequestDrawerProps) {
  return (
    <Drawer
      open={request !== null}
      onClose={onClose}
      title={request?.partName ?? 'Purchase Request'}
      subtitle={request ? `${request.id} · ${request.jobId}` : undefined}
    >
      {request && (
        <div className="space-y-5 text-sm">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <PurchaseStatusText status={request.status} />
            <span className="font-mono text-lg font-semibold text-slate-900 tabular-nums">
              {formatInr(request.totalAmountInr)}
            </span>
          </div>

          <dl className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-xs text-slate-500">Part SKU</dt>
              <dd className="mt-0.5 font-mono text-xs font-medium text-slate-900">
                {request.partSku}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Quantity</dt>
              <dd className="mt-0.5 font-mono font-medium text-slate-900 tabular-nums">
                {request.quantity} unit(s)
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Appliance</dt>
              <dd className="mt-0.5 text-slate-800">{request.applianceSummary}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Compatibility Check</dt>
              <dd
                className={`mt-0.5 font-medium ${
                  request.compatibilityVerified ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {request.compatibilityVerified
                  ? 'Verified against appliance model'
                  : 'Compatibility not confirmed'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Requested By</dt>
              <dd className="mt-0.5 text-slate-800">{request.requestedByTechnicianName}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Requested At</dt>
              <dd className="mt-0.5 font-mono text-xs text-slate-700 tabular-nums">
                {formatDateTime(request.requestedAtIso)}
              </dd>
            </div>
          </dl>

          <div className="border-t border-slate-100 pt-4 space-y-1.5">
            <h3 className="text-xs font-semibold text-slate-900">Supplier quote reference</h3>
            <p className="text-slate-700">{request.quote.supplierName}</p>
            <p className="text-xs text-slate-500 font-mono tabular-nums">
              Ref {request.quote.quoteReference} · Unit {formatInr(request.quote.unitPriceInr)} ·
              Est. {request.quote.estimatedLeadTimeDays} day lead time
            </p>
          </div>

          {request.decisionNote && (
            <div className="border-t border-slate-100 pt-4 space-y-1">
              <h3 className="text-xs font-semibold text-slate-900">Recorded decision</h3>
              <p className="text-slate-700">{request.decisionNote}</p>
              <p className="text-xs text-slate-500 tabular-nums">
                {request.decidedByManagerName}
                {request.decidedAtIso ? ` · ${formatDateTime(request.decidedAtIso)}` : ''}
              </p>
            </div>
          )}

          <div className="border-t border-slate-200 pt-4 space-y-3">
            <FeedbackBanner
              tone="info"
              title="Approval execution connects in Phase 2 / 4"
              description="No payment or approval mutation runs in the browser. Authoritative manager approval and audit persistence execute on the Python + FastAPI backend."
            />
            <div className="grid grid-cols-2 gap-3">
              <Button variant="primary" disabled>
                <Check className="h-4 w-4" aria-hidden="true" />
                <span>Approve</span>
              </Button>
              <Button variant="secondary" disabled>
                <X className="h-4 w-4" aria-hidden="true" />
                <span>Reject</span>
              </Button>
            </div>
          </div>
        </div>
      )}
    </Drawer>
  );
}
