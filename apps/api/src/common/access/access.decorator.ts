import { SetMetadata } from '@nestjs/common';

export type UserState = 'pending_consent' | 'active' | 'suspended' | 'deletion_pending';
export type StaffRole = 'ops' | 'support' | 'super_admin';

/**
 * R-1 (08 §1.6): every route declares its realm, authentication and, for sessions, the
 * account states and active role it allows. A route without a policy fails closed at
 * runtime, and the route-coverage test fails CI before it can ship.
 */
export type AccessPolicy =
  | { realm: 'app'; auth: 'none' }
  | { realm: 'app'; auth: 'optional' }
  | {
      realm: 'app';
      auth: 'session';
      states: readonly UserState[];
      role: 'homeowner' | 'professional' | 'any';
    }
  | { realm: 'admin'; auth: 'none' }
  | { realm: 'admin'; auth: 'staff'; staffRoles: readonly StaffRole[] };

export const ACCESS_KEY = 'tatva:access';
export const MAINTENANCE_EXEMPT_KEY = 'tatva:maintenance-exempt';

export const Access = (policy: AccessPolicy) => SetMetadata(ACCESS_KEY, policy);

/** Public member-realm route: no session needed. */
export const Public = () => Access({ realm: 'app', auth: 'none' });

/**
 * Stays available while maintenance is on (08 §1.15): GET /app/status, and the health
 * probes so the load balancer does not replace a healthy box during a maintenance window.
 */
export const MaintenanceExempt = () => SetMetadata(MAINTENANCE_EXEMPT_KEY, true);
