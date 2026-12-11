import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '@/src/auth/AuthContext';
import { LogOut } from 'lucide-react';

export function TechnicianLayout() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();

  function handleSwitchRole() {
    signOut();
    navigate('/login', { replace: true });
  }

  return (
    <div className="min-h-screen bg-page-bg text-slate-900 flex flex-col">
      {/* Compact single-row sticky top bar */}
      <header className="sticky top-0 z-30 h-16 border-b border-[#C2D6BC] bg-white/80 backdrop-blur-md shadow-xs">
        <div className="mx-auto flex h-full w-full max-w-6xl items-center justify-between gap-3 sm:gap-6 px-4 sm:px-6">
          <Link
            to="/technician/jobs"
            className="font-display text-xl font-bold tracking-tight text-sidebar-bg whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            <div className="w-7 h-7 bg-primary-emerald rounded-lg flex items-center justify-center shadow-xs">
               <div className="w-3 h-3 bg-white rounded-xs rotate-45" />
            </div>
            <span>FixFlow</span>
          </Link>

          <nav className="flex items-center gap-2 sm:gap-4" aria-label="Technician navigation">
            <NavLink
              to="/technician/jobs"
              className={({ isActive }) =>
                `text-xs sm:text-sm font-bold uppercase tracking-wider whitespace-nowrap shrink-0 px-3 py-1.5 rounded-lg transition-all ${
                  isActive
                    ? 'bg-panel-bg text-primary-emerald border border-border-base'
                    : 'text-slate-500 hover:text-primary-emerald hover:bg-slate-50'
                }`
              }
            >
              Jobs
            </NavLink>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {user && (
              <span className="hidden md:inline text-[11px] font-bold uppercase tracking-wider text-slate-400">
                {user.displayName}
              </span>
            )}
            <button
              type="button"
              onClick={handleSwitchRole}
              className="flex items-center gap-2 min-h-[36px] rounded-lg border border-border-base bg-white px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-700 hover:bg-panel-bg hover:text-sidebar-bg hover:border-slate-300 transition-all shadow-xs active:scale-95"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 px-4 py-6 sm:px-6 sm:py-8">
        <div className="mx-auto w-full max-w-6xl">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
