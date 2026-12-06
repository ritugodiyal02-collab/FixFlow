import { Link } from 'react-router-dom';
import { useAuth } from '@/src/auth/AuthContext';
import { getRoleHomePath } from '@/src/auth/demoUsers';

export function NotFoundPage() {
  const { user } = useAuth();
  const targetPath = user ? getRoleHomePath(user.role) : '/login';

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 text-center">
      <p className="font-mono text-xs font-medium text-slate-500">404</p>
      <h1 className="mt-2 text-2xl font-bold text-slate-900">Page not found</h1>
      <p className="mt-1.5 max-w-md text-sm text-slate-600">
        The FixFlow route you requested does not exist in this workspace.
      </p>
      <Link
        to={targetPath}
        className="mt-6 inline-flex min-h-[44px] items-center rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 transition-colors"
      >
        Return to workspace
      </Link>
    </div>
  );
}
