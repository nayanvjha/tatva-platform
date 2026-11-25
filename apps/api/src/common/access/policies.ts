import type { AccessPolicy } from './access.decorator';

/**
 * TD-08: shared access policies for new code (G-10 onward). Older modules keep their local
 * constants; only routes written after G-10 use these, so nothing existing changes behaviour.
 *
 * - MEMBER_READ: any signed-in member (homeowner or professional), suspended accounts may read.
 * - MEMBER_WRITE: any active member. Professionals reach projects only as members, so project
 *   routes use these and the service's `projectAccess` decides the role (never the account role).
 */
export const MEMBER_READ: AccessPolicy = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'any',
} as const;

export const MEMBER_WRITE: AccessPolicy = {
  realm: 'app',
  auth: 'session',
  states: ['active'],
  role: 'any',
} as const;
