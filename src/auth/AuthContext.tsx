import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { DEMO_USERS } from '@/src/auth/demoUsers';
import type { AuthContextValue, AuthUser } from '@/src/auth/types';
import type { UserRole } from '@/src/types/domain';

const SESSION_STORAGE_KEY = 'fixflow_phase1_demo_role';

function readStoredDemoUser(): AuthUser | null {
  try {
    const stored = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (stored === 'technician' || stored === 'manager') {
      return DEMO_USERS[stored];
    }
  } catch {
    // Ignore storage access errors in restricted iframe environments.
  }
  return null;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Isolated Phase 1 demo auth provider.
 * Replace this provider's internals with Firebase Authentication (`onAuthStateChanged` + ID token
 * provider wiring into `apiClient.setAuthTokenProvider`) in the authentication phase.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(() => readStoredDemoUser());

  const selectDemoRole = useCallback((role: UserRole) => {
    const selectedUser = DEMO_USERS[role];
    setUser(selectedUser);
    try {
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, role);
    } catch {
      // Ignore storage write errors.
    }
  }, []);

  const signOut = useCallback(() => {
    setUser(null);
    try {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // Ignore storage removal errors.
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isAuthenticated: user !== null,
      isDemoAuth: true,
      selectDemoRole,
      signOut,
    }),
    [user, selectDemoRole, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider.');
  }
  return context;
}
