import type { ReactNode } from 'react';

interface PageHeaderProps {
  title: string;
  description?: string;
  action?: ReactNode;
}

export function PageHeader({ title, description, action }: PageHeaderProps) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-[#D5E5D3] pb-6">
      <div className="min-w-0 space-y-1">
        <h1 className="text-2xl font-black tracking-tight text-slate-900 sm:text-3xl uppercase">
          {title}
        </h1>
        {description && (
          <p className="max-w-2xl text-sm text-slate-500 font-medium leading-relaxed italic">{description}</p>
        )}
      </div>
      {action && <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">{action}</div>}
    </div>
  );
}
