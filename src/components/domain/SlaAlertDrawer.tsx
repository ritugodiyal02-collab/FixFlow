import { CheckCircle2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/src/components/ui/Button';
import { Drawer } from '@/src/components/ui/Drawer';
import { FeedbackBanner } from '@/src/components/ui/StateBlocks';
import { SlaSeverityText, StatusText } from '@/src/components/ui/StatusText';
import type { SlaAlert } from '@/src/types/domain';
import { formatDateTime } from '@/src/utils/format';

interface SlaAlertDrawerProps {
  alert: SlaAlert | null;
  onClose: () => void;
}

export function SlaAlertDrawer({ alert, onClose }: SlaAlertDrawerProps) {
  return (
    <Drawer
      open={alert !== null}
      onClose={onClose}
      title={alert?.jobTitle ?? 'SLA Alert'}
      subtitle={alert ? `${alert.id} · ${alert.jobId}` : undefined}
    >
      {alert && (
        <div className="space-y-5 text-sm">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            {alert.status === 'OPEN' ? (
              <SlaSeverityText severity={alert.severity} />
            ) : (
              <StatusText label="Resolved" tone="success" />
            )}
            <span className="font-mono text-xs text-slate-600 tabular-nums">
              Deadline {formatDateTime(alert.slaDeadlineIso)}
            </span>
          </div>

          <div className="space-y-1.5">
            <h3 className="text-xs font-semibold text-slate-900">Identified delay reason</h3>
            <p className="text-slate-700 leading-relaxed">{alert.delayReason}</p>
          </div>

          <div className="space-y-1.5">
            <h3 className="text-xs font-semibold text-slate-900">Recommended next step</h3>
            <p className="text-slate-700 leading-relaxed">{alert.recommendedAction}</p>
          </div>

          <dl className="grid grid-cols-2 gap-4 border-t border-slate-100 pt-4 text-xs">
            <div>
              <dt className="text-slate-500">Technician</dt>
              <dd className="mt-0.5 font-medium text-slate-900">{alert.technicianName}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Location</dt>
              <dd className="mt-0.5 font-medium text-slate-900">{alert.customerLocality}</dd>
            </div>
          </dl>

          <div className="flex flex-wrap gap-3 border-t border-slate-100 pt-4">
            <Link
              to={`/manager/jobs?selected=${alert.jobId}`}
              className="inline-flex min-h-[38px] items-center rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
            >
              Inspect job {alert.jobId}
            </Link>
            <Button variant="secondary" size="sm" disabled>
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Mark resolved (Phase 6)</span>
            </Button>
          </div>

          <FeedbackBanner
            tone="info"
            title="Proactive SLA alerting engine activates in Phase 6"
            description="SLA threshold evaluation and alert resolution persistence will run on the Python + FastAPI backend after the core recovery workflow is verified."
          />
        </div>
      )}
    </Drawer>
  );
}
