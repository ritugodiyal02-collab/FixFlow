import type { AuthUser } from '@/src/auth/types';
import type { UserRole } from '@/src/types/domain';

/**
 * Temporary Phase 1 demo personas.
 * Frontend role selection is strictly for UI navigation preview and is NOT security or authorisation.
 */
export const DEMO_USERS: Record<UserRole, AuthUser> = {
  technician: {
    id: 'tech-01',
    displayName: 'Rohan Verma',
    email: 'rohan.verma@fixflow.demo',
    role: 'technician',
    title: 'Senior Field Technician',
    territory: 'Bengaluru East',
  },
  manager: {
    id: 'mgr-01',
    displayName: 'Priya Nair',
    email: 'priya.nair@fixflow.demo',
    role: 'manager',
    title: 'Service Operations Manager',
    territory: 'Bengaluru Operations Hub',
  },
};

export function getRoleHomePath(role: UserRole): string {
  return role === 'technician' ? '/technician/jobs' : '/manager/dashboard';
}
