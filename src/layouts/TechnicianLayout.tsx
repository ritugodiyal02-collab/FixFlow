import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '@/src/auth/AuthContext';

export function TechnicianLayout() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();

  function handleSwitchRole() {
    signOut();
    navigate('/login', { replace: true });
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Compact single-row sticky top bar (56px height to respect mobile sticky budget) */}
      <header className="sticky top-0 z-30 h-14 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex h-full w-full max-w-6xl items-center justify-between gap-3 sm:gap-6 px-4 sm:px-6">
          <Link
            to="/technician/jobs"
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            FixFlow
          </Link>

          <nav className="flex items-center gap-4 sm:gap-6" aria-label="Technician navigation">
            <NavLink
              to="/technician/jobs"
              className={({ isActive }) =>
                `text-sm whitespace-nowrap shrink-0 transition-colors ${
                  isActive
                    ? 'font-semibold text-blue-700'
                    : 'font-medium text-slate-600 hover:text-slate-900'
                }`
              }
            >
              Assigned Jobs
            </NavLink>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {user && (
              <span className="hidden md:inline text-xs text-slate-500 whitespace-nowrap">
                {user.displayName} · Mock data preview
              </span>
            )}
            <button
              type="button"
              onClick={handleSwitchRole}
              className="min-h-[40px] sm:min-h-[34px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap shrink-0 transition-colors"
            >
              Switch role
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 px-4 py-5 sm:px-6 sm:py-7">
        <div className="mx-auto w-full max-w-6xl">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
