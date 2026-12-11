import {
  CheckCircle2,
  Circle,
  Loader2,
  XCircle,
} from 'lucide-react';
import type { WorkflowProgressStep, WorkflowStepStatus } from '@/src/utils/technicianWorkflow';

interface WorkflowProgressCardProps {
  steps: WorkflowProgressStep[];
}

const STATUS_META: Record<
  WorkflowStepStatus,
  { label: string; textClass: string; nodeClass: string }
> = {
  pending: {
    label: 'Pending',
    textClass: 'text-slate-400',
    nodeClass: 'text-slate-300 bg-slate-50 border-slate-200',
  },
  in_progress: {
    label: 'Active',
    textClass: 'text-emerald-700',
    nodeClass: 'text-emerald-600 bg-emerald-50 border-emerald-100',
  },
  completed: {
    label: 'Done',
    textClass: 'text-emerald-800',
    nodeClass: 'text-white bg-primary-emerald border-primary-emerald shadow-emerald-100 shadow-md',
  },
  failed: {
    label: 'Issue',
    textClass: 'text-red-700',
    nodeClass: 'text-red-600 bg-red-50 border-red-100',
  },
};

function StepIcon({ status }: { status: WorkflowStepStatus }) {
  const iconClass = 'h-3 w-3 shrink-0';
  switch (status) {
    case 'completed':
      return <CheckCircle2 className={iconClass} aria-hidden="true" />;
    case 'in_progress':
      return <Loader2 className={`${iconClass} animate-spin`} aria-hidden="true" />;
    case 'failed':
      return <XCircle className={iconClass} aria-hidden="true" />;
    case 'pending':
      return <Circle className={iconClass} aria-hidden="true" />;
  }
}

export function WorkflowProgressCard({
  steps,
}: WorkflowProgressCardProps) {
  const completedCount = steps.filter((step) => step.status === 'completed').length;

  return (
    <section
      aria-label="Workflow progress"
      className="rounded-2xl border border-border-base bg-card-bg p-5 space-y-4 shadow-sm"
    >
      {/* Workflow Stepper */}
      <div className="flex items-center justify-between gap-2 px-1">
        <h2 className="text-xs font-bold uppercase tracking-widest text-slate-400">Workflow Tracker</h2>
        <span className="font-mono text-[10px] font-bold text-primary-emerald bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-100 tabular-nums">
          {completedCount}/{steps.length} COMPLETE
        </span>
      </div>

      <ol className="space-y-0 border-l-2 border-slate-100 ml-2.5 pt-1">
        {steps.map((step) => {
          const meta = STATUS_META[step.status];
          return (
            <li key={step.id} className="relative pl-7 pb-6 last:pb-1">
              {/* Connector Dot */}
              <div className={`absolute -left-[11px] top-0 flex h-5 w-5 items-center justify-center rounded-full border transition-all duration-300 ${meta.nodeClass}`}>
                <StepIcon status={step.status} />
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2 mb-0.5">
                  <span className={`text-[11px] font-bold uppercase tracking-tight ${step.status === 'pending' ? 'text-slate-400' : 'text-slate-900'}`}>
                    {step.label}
                  </span>
                  <span className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded-sm border ${meta.textClass} ${meta.nodeClass.split(' ')[1]}`}>
                    {meta.label}
                  </span>
                </div>
                <p className={`text-[11px] leading-snug line-clamp-2 ${step.status === 'pending' ? 'text-slate-300' : 'text-slate-500 font-medium'}`}>
                  {step.detail}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
