import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/src/auth/AuthContext';
import { getRoleHomePath } from '@/src/auth/demoUsers';
import type { UserRole } from '@/src/types/domain';

interface RequireRoleProps {
  allowedRoles: UserRole[];
  children: ReactNode;
}

/**
 * Client-side navigation guard for workspace routing.
 * Note: This improves UX only; authoritative access control is enforced server-side in FastAPI.
 */
export function RequireRole({ allowedRoles, children }: RequireRoleProps) {
  const { user, isAuthenticated } = useAuth();
  const location = useLocation();

  if (!isAuthenticated || !user) {
    const returnTo = `${location.pathname}${location.search}`;
    return <Navigate to="/login" state={{ from: returnTo }} replace />;
  }

  if (!allowedRoles.includes(user.role)) {
    return <Navigate to={getRoleHomePath(user.role)} replace />;
  }

  return <>{children}</>;
}
