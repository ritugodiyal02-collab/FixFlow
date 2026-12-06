import { ArrowRight, ShieldAlert, UserCheck, Wrench } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/src/auth/AuthContext';
import { DEMO_USERS, getRoleHomePath } from '@/src/auth/demoUsers';
import { FeedbackBanner } from '@/src/components/ui/StateBlocks';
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
    workspaceTitle: 'Field Technician Workspace',
    summary: 'Mobile-first job queue, appliance details, visit records, and voice-session entry point.',
    capabilities: [
      'View assigned AC and refrigerator service jobs',
      'Inspect persisted visit reports, stock checks, and revisit slots',
      'Prepared for Phase 3 Gemini Live API voice reporting',
    ],
    icon: Wrench,
  },
  {
    role: 'manager',
    workspaceTitle: 'Service Manager Workspace',
    summary: 'Desktop operations console for purchase approvals, job oversight, and SLA monitoring.',
    capabilities: [
      'Review pending spare-part purchase requests and quotes',
      'Track incomplete repairs and per-job audit histories',
      'Monitor proactive SLA alerts and delay reasons',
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
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between px-4 sm:px-6">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900">
            FixFlow
          </span>
          <span className="text-xs text-slate-500 whitespace-nowrap">
            Field-Service Operations
          </span>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-10 sm:px-6">
        <div className="w-full max-w-4xl space-y-6">
          <div className="max-w-2xl">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Select a workspace to continue
            </h1>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Choose either the mobile-first technician view or the desktop service manager console
              to explore the Phase 1 frontend foundation with synthetic demo records.
            </p>
          </div>

          <FeedbackBanner
            tone="info"
            title="Temporary Phase 1 demo role selector"
            description="Frontend role selection is isolated for UI preview only and does not provide authentication or authorisation. It will be replaced by Firebase email/password sign-in and server-side FastAPI role enforcement."
          />

          <div className="grid gap-5 md:grid-cols-2">
            {ROLE_OPTIONS.map((option) => {
              const Icon = option.icon;
              const persona = DEMO_USERS[option.role];
              return (
                <section
                  key={option.role}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6"
                >
                  <div>
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 shrink-0">
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <h2 className="text-base font-semibold text-slate-900">
                          {option.workspaceTitle}
                        </h2>
                        <p className="text-xs text-slate-500 truncate">
                          {persona.displayName} · {persona.territory}
                        </p>
                      </div>
                    </div>

                    <p className="mt-4 text-sm text-slate-600 leading-relaxed">
                      {option.summary}
                    </p>

                    <ul className="mt-4 space-y-2 border-t border-slate-100 pt-4 text-xs text-slate-600">
                      {option.capabilities.map((capability) => (
                        <li key={capability} className="flex items-start gap-2">
                          <span className="mt-1.5 h-1 w-1 rounded-full bg-slate-400 shrink-0" aria-hidden="true" />
                          <span>{capability}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-6 pt-4 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => handleSelectRole(option.role)}
                      className="flex min-h-[44px] w-full items-center justify-between rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-800 active:bg-blue-900 transition-colors duration-150"
                    >
                      <span>Continue as {option.role === 'technician' ? 'Technician' : 'Service Manager'}</span>
                      <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                    </button>
                  </div>
                </section>
              );
            })}
          </div>

          <div className="flex items-start gap-2.5 text-xs text-slate-500">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
            <p>
              Backend workflows, procurement approvals, Firestore persistence, and Gemini Live voice
              orchestration will run on the external Python + FastAPI + Google ADK service.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
