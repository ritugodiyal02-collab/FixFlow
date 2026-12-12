import { ArrowRight, ShieldAlert, UserCheck, Wrench } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/src/auth/AuthContext';
import { DEMO_USERS, getRoleHomePath } from '@/src/auth/demoUsers';
import type { UserRole } from '@/src/types/domain';

interface LoginLocationState {
  from?: string;
}

interface RoleOptionCard {
  role: UserRole;
  workspaceTitle: string;
  summary: string;
  capabilities: string[];
  icon: typeof Wrench;
}

const ROLE_OPTIONS: readonly RoleOptionCard[] = [
  {
    role: 'technician',
    workspaceTitle: 'Technician Workspace',
    summary: 'Mobile-first job queue, appliance details, and voice-session reporting.',
    capabilities: [
      'View assigned service jobs',
      'Multi-language voice reporting',
      'Stock & revisit scheduling',
    ],
    icon: Wrench,
  },
  {
    role: 'manager',
    workspaceTitle: 'Operations Manager',
    summary: 'Desktop console for purchase approvals and field oversight.',
    capabilities: [
      'Approve spare-part requests',
      'Monitor SLA performance',
      'View job audit histories',
    ],
    icon: UserCheck,
  },
];

export function LoginPage() {
  const { selectDemoRole } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const locationState = location.state as LoginLocationState | null;

  function handleSelectRole(role: UserRole) {
    selectDemoRole(role);
    const requestedPath = locationState?.from;
    const expectedPrefix = role === 'technician' ? '/technician/' : '/manager/';
    const destination =
      requestedPath && requestedPath.startsWith(expectedPrefix)
        ? requestedPath
        : getRoleHomePath(role);
    navigate(destination, { replace: true });
  }

  return (
    <div className="min-h-screen bg-page-bg text-slate-900 flex flex-col">
      <header className="border-b border-border-base bg-white shadow-xs">
        <div className="mx-auto flex h-16 w-full max-w-5xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-primary-emerald rounded-lg flex items-center justify-center shadow-inner">
               <div className="w-4 h-4 bg-white rounded-xs rotate-45" />
            </div>
            <span className="font-display text-xl font-bold tracking-tight text-sidebar-bg">
              FixFlow
            </span>
          </div>
          <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 whitespace-nowrap">
            Field Operations
          </span>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-12 sm:px-6">
        <div className="w-full max-w-4xl space-y-8">
          <div className="text-center space-y-2">
            <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
              Welcome to FixFlow
            </h1>
            <p className="text-sm text-slate-500 font-medium max-w-md mx-auto">
              Select your role to access the field-service dashboard and manage repairs.
            </p>
          </div>

          <div className="grid gap-6 md:grid-cols-2">
            {ROLE_OPTIONS.map((option) => {
              const Icon = option.icon;
              const persona = DEMO_USERS[option.role];
              return (
                <section
                  key={option.role}
                  className="flex flex-col justify-between rounded-2xl border border-border-base bg-card-bg p-8 shadow-md hover:shadow-xl hover:border-emerald-200 transition-all duration-300 group"
                >
                  <div>
                    <div className="flex items-center gap-4">
                      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-panel-bg text-primary-emerald border border-border-base group-hover:bg-primary-emerald group-hover:text-white transition-colors shrink-0 shadow-inner">
                        <Icon className="h-6 w-6" aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <h2 className="text-lg font-bold text-slate-900 group-hover:text-primary-emerald transition-colors">
                          {option.workspaceTitle}
                        </h2>
                        <p className="text-xs text-slate-400 font-bold uppercase tracking-tighter truncate">
                          {persona.displayName}
                        </p>
                      </div>
                    </div>

                    <p className="mt-6 text-sm text-slate-600 leading-relaxed font-medium">
                      {option.summary}
                    </p>

                    <ul className="mt-6 space-y-3 border-t border-slate-50 pt-6">
                      {option.capabilities.map((capability) => (
                        <li key={capability} className="flex items-start gap-3">
                          <div className="mt-1 h-1.5 w-1.5 rounded-full bg-primary-emerald shrink-0 shadow-[0_0_8px_rgba(5,150,105,0.4)]" />
                          <span className="text-xs text-slate-500 font-bold leading-tight">{capability}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-8">
                    <button
                      type="button"
                      onClick={() => handleSelectRole(option.role)}
                      className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-primary-emerald text-white font-bold uppercase tracking-widest text-[11px] shadow-emerald-100 shadow-lg hover:bg-emerald-700 active:scale-95 transition-all"
                    >
                      <span>Enter Workspace</span>
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                </section>
              );
            })}
          </div>

          <div className="flex items-center justify-center gap-4 pt-4">
             <div className="h-px flex-1 bg-slate-200" />
             <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400 whitespace-nowrap">
                <ShieldAlert className="h-3 w-3" />
                <span>Secure Demo Access</span>
             </div>
             <div className="h-px flex-1 bg-slate-200" />
          </div>
        </div>
      </main>
    </div>
  );
}
