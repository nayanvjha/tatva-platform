import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { ApiError } from '../errors/api-error';
import type { Actor, ActorRequest } from './access.guard';

export type UserActor = Extract<Actor, { kind: 'user' }>;

/** The signed-in member resolved by AccessGuard. Only valid on `session` routes. */
export const CurrentUser = createParamDecorator(
  (_: unknown, context: ExecutionContext): UserActor => {
    const actor = context.switchToHttp().getRequest<ActorRequest>().actor;
    if (actor?.kind !== 'user') throw new ApiError('UNAUTHENTICATED');
    return actor;
  },
);

/** Every non-deleted state; used by routes such as GET /me and logout that work in any state. */
export const ANY_STATE = ['pending_consent', 'active', 'suspended', 'deletion_pending'] as const;

export type StaffActor = Extract<Actor, { kind: 'staff' }>;

/** The signed-in staff member resolved by AccessGuard. Only valid on `staff` routes. */
export const CurrentStaff = createParamDecorator(
  (_: unknown, context: ExecutionContext): StaffActor => {
    const actor = context.switchToHttp().getRequest<ActorRequest>().actor;
    if (actor?.kind !== 'staff') throw new ApiError('UNAUTHENTICATED');
    return actor;
  },
);
