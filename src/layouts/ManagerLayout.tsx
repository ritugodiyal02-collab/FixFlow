import {
  AlertTriangle,
  Briefcase,
  ClipboardCheck,
  LayoutDashboard,
  LogOut,
  Menu,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/src/auth/AuthContext';

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
}

const MANAGER_NAV_ITEMS: readonly NavItem[] = [
  { to: '/manager/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/manager/approvals', label: 'Approvals', icon: ClipboardCheck },
  { to: '/manager/jobs', label: 'Jobs', icon: Briefcase },
  { to: '/manager/sla-alerts', label: 'SLA Alerts', icon: AlertTriangle },
];

const ROUTE_BREADCRUMBS: Record<string, string> = {
  '/manager/dashboard': 'Dashboard',
  '/manager/approvals': 'Approvals',
  '/manager/jobs': 'Jobs',
  '/manager/sla-alerts': 'SLA Alerts',
};

function ManagerNavLinks({
  mobile = false,
  onNavigate,
}: {
  mobile?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <nav
      className="flex-1 px-3 py-4 space-y-1"
      aria-label={mobile ? 'Manager mobile navigation' : 'Manager workspace navigation'}
    >
      {MANAGER_NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            onClick={onNavigate}
            className={({ isActive }) =>
              `flex ${mobile ? 'min-h-[44px]' : ''} items-center gap-3 rounded-lg px-3 py-2 text-sm whitespace-nowrap transition-all duration-200 ${
                isActive
                  ? 'bg-sidebar-active text-white shadow-sm'
                  : mobile 
                    ? 'text-slate-600 hover:bg-slate-50' 
                    : 'text-emerald-100/80 hover:bg-white/10 hover:text-white'
              }`
            }
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{item.label}</span>
          </NavLink>
        );
      })}
    </nav>
  );
}

export function ManagerLayout() {
  const { user, signOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const currentSection = ROUTE_BREADCRUMBS[location.pathname] ?? 'Operations';

  useEffect(() => {
    if (!mobileMenuOpen) {
      return;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [mobileMenuOpen]);

  function handleSignOut() {
    signOut();
    navigate('/login', { replace: true });
  }

  return (
    <div className="min-h-screen bg-page-bg text-slate-900 flex">
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-[#0E3B27] bg-sidebar-bg shadow-lg z-40">
        <div className="flex h-16 items-center px-6 border-b border-[#0E3B27]">
          <Link
            to="/manager/dashboard"
            className="font-display text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            <div className="w-8 h-8 bg-primary-emerald rounded-lg flex items-center justify-center shadow-inner">
              <div className="w-4 h-4 bg-white rounded-xs rotate-45" />
            </div>
            <span>FixFlow</span>
          </Link>
        </div>

        <ManagerNavLinks />

        <div className="border-t border-[#0E3B27] p-4 bg-[#0D3B26]/50">
          {user && (
            <div className="mb-4 px-2 min-w-0">
              <p className="text-sm font-semibold text-white truncate">{user.displayName}</p>
              <p className="text-xs text-emerald-200/60 truncate">
                {user.title} · {user.territory}
              </p>
            </div>
          )}
          <button
            type="button"
            onClick={handleSignOut}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-emerald-100/70 hover:bg-white/10 hover:text-white transition-colors border border-transparent hover:border-white/10"
          >
            <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      {/* Mobile slide-over navigation */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-white border-r border-border-base shadow-2xl">
            <div className="flex h-16 items-center justify-between px-5 border-b border-border-base bg-panel-bg">
              <span className="font-display text-lg font-bold tracking-tight text-sidebar-bg flex items-center gap-2">
                 <div className="w-6 h-6 bg-primary-emerald rounded-md" />
                 FixFlow
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="flex h-10 w-10 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <ManagerNavLinks mobile onNavigate={() => setMobileMenuOpen(false)} />

            <div className="border-t border-border-base p-5 bg-panel-bg">
              {user && (
                <div className="mb-4 min-w-0">
                  <p className="text-sm font-bold text-slate-900 truncate">{user.displayName}</p>
                  <p className="text-xs text-slate-500 truncate">{user.territory}</p>
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  handleSignOut();
                }}
                className="flex min-h-[44px] w-full items-center gap-2 rounded-lg bg-white border border-border-base px-4 py-2 text-sm font-bold text-red-600 shadow-xs active:scale-95 transition-all"
              >
                <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Sign out</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main workspace column */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-64">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-border-base bg-white/80 backdrop-blur-md px-4 sm:px-6 lg:px-8 shadow-xs">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="flex h-10 w-10 -ml-2 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 lg:hidden transition-colors"
            >
              <Menu className="h-6 w-6" aria-hidden="true" />
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 hidden sm:inline whitespace-nowrap">Operations</span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-bold text-sidebar-bg truncate">{currentSection}</span>
            </nav>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <span className="hidden md:inline text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Live Environment
            </span>
            <div className="h-4 w-px bg-slate-200 hidden md:block" />
            <button
              type="button"
              onClick={handleSignOut}
              className="min-h-[36px] rounded-lg border border-border-base bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-panel-bg hover:text-sidebar-bg hover:border-slate-300 transition-all shadow-xs active:scale-95"
            >
              Switch role
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto w-full max-w-[1320px]">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
