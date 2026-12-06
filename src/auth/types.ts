import type { UserRole } from '@/src/types/domain';

export interface AuthUser {
  id: string;
  displayName: string;
  email: string;
  role: UserRole;
  title: string;
  territory: string;
}

export interface AuthContextValue {
  user: AuthUser | null;
  isAuthenticated: boolean;
  /**
   * Explicitly identifies that the current session uses the temporary Phase 1 demo selector.
   * Will be replaced by Firebase Authentication (email/password + server-verified ID tokens).
   */
  isDemoAuth: true;
  selectDemoRole: (role: UserRole) => void;
  signOut: () => void;
}
