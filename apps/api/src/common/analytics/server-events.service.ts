import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  EVENT_SCHEMA_VERSION,
  SERVER_EVENT_ACTOR,
  SERVER_EVENT_ENTITY,
  SERVER_EVENT_PROPS,
  SERVER_EVENTS_NEVER_FORWARDED,
  type ServerEventName,
  type ServerEventProps,
} from '@tatva/contracts';
import { schema } from '@tatva/db';
import type { Tx } from '../database/transaction';
import { analyticsConsented } from './consent';

/** A member acting (the default shape every P6 and P7 owner write passes). */
export interface UserEventActor {
  userId: string;
  /** Null for a member who has not chosen a role yet (P8 public reads). */
  role: 'homeowner' | 'professional' | null;
}
/** A staff member acting (D-P7-35): `staff_id` set, never forwarded (`analytics_staff_ck`). */
export interface StaffEventActor {
  staffId: string;
}
/** The system acting on a member's record: the member is the subject, not the actor. */
export interface SystemEventActor {
  system: true;
  subjectUserId?: string;
  role?: 'homeowner' | 'professional';
}
/** A visitor with no account (P8 public reads and website leads): no user id is stored. */
export interface GuestEventActor {
  guest: true;
}
export type ServerEventActor =
  UserEventActor | StaffEventActor | SystemEventActor | GuestEventActor;

function actorKind(actor: ServerEventActor): 'user' | 'staff' | 'system' | 'guest' {
  if ('staffId' in actor) return 'staff';
  if ('system' in actor) return 'system';
  if ('guest' in actor) return 'guest';
  return 'user';
}

/** `viewer` events (P8) accept a member or a guest, `staff_or_system` (P14) staff or the worker; every other event has exactly one kind. */
function actorAllowed(expected: (typeof SERVER_EVENT_ACTOR)[ServerEventName], kind: string) {
  if (expected === 'viewer') return kind === 'user' || kind === 'guest';
  if (expected === 'staff_or_system') return kind === 'staff' || kind === 'system';
  return expected === kind;
}

const isServerEvent = (name: string): name is ServerEventName =>
  Object.prototype.hasOwnProperty.call(SERVER_EVENT_PROPS, name);

/**
 * Server analytics events (13 §2, D-P6-06): one `analytics_events` row written inside the
 * business transaction, so a rolled-back action never counts. `source = server`,
 * `actor_type = user`, `forward_state = pending` (J-20 applies analytics consent when it
 * forwards, P15). Staff events (`actor_type = staff`) are written `never`; system events carry
 * the member they concern as `user_id` (P7, D-P7-35). Props are checked against the strict schema in `@tatva/contracts`: an unknown
 * name or an extra prop is a defect and throws, which rolls the business change back with it.
 */
@Injectable()
export class ServerEventsService {
  async write<N extends ServerEventName>(
    tx: Tx,
    actor: ServerEventActor,
    name: N,
    props: ServerEventProps<N>,
  ): Promise<void> {
    if (!isServerEvent(name)) throw new Error(`unknown server event: ${String(name)}`);
    // Each event has one actor kind (13 §2.3, D-P7-35): a staff decision is never written as a
    // member's action, and a member's action never as staff work.
    const kind = actorKind(actor);
    if (!actorAllowed(SERVER_EVENT_ACTOR[name], kind)) {
      throw new Error(`server event ${name} needs a ${SERVER_EVENT_ACTOR[name]} actor`);
    }
    const parsed = SERVER_EVENT_PROPS[name].safeParse(props);
    if (!parsed.success) {
      throw new Error(
        `server event ${name} props invalid: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.code}`).join(', ')}`,
      );
    }
    const data = parsed.data as Record<string, unknown>;
    const entityKey = SERVER_EVENT_ENTITY[name];
    const entityId = entityKey === null ? null : data[entityKey];
    // Staff work is not product analytics (`analytics_staff_ck`, SERVER_EVENTS_NEVER_FORWARDED).
    // A member's own rows follow the analytics consent at write (D-P15-16): there is no forwarder
    // to apply it later (D-P15-01).
    const member =
      'userId' in actor ? actor.userId : 'system' in actor ? actor.subjectUserId : undefined;
    const never =
      kind === 'staff' ||
      SERVER_EVENTS_NEVER_FORWARDED.has(name) ||
      (member !== undefined && !(await analyticsConsented(tx, member)));
    await tx.insert(schema.analyticsEvents).values({
      eventId: randomUUID(),
      name,
      schemaVersion: EVENT_SCHEMA_VERSION[name],
      source: 'server',
      actorType: kind,
      userId:
        'userId' in actor ? actor.userId : 'system' in actor ? (actor.subjectUserId ?? null) : null,
      staffId: 'staffId' in actor ? actor.staffId : null,
      role: 'role' in actor ? (actor.role ?? null) : null,
      entityId: typeof entityId === 'string' ? entityId : null,
      props: data,
      occurredAt: new Date(),
      forwardState: never ? 'never' : 'pending',
    });
  }
}
