import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  SERVER_EVENT_ACTOR,
  SERVER_EVENT_ENTITY,
  SERVER_EVENT_PROPS,
  type ServerEventName,
  type ServerEventProps,
} from '@tatva/contracts';
import { schema } from '@tatva/db';
import type { Tx } from '../database/transaction';

/** Server events carry schema version 1 until a props schema changes shape (13 §2). */
export const SERVER_EVENT_SCHEMA_VERSION = 1;

export interface ServerEventActor {
  userId: string;
  role: 'homeowner' | 'professional';
}

const isServerEvent = (name: string): name is ServerEventName =>
  Object.prototype.hasOwnProperty.call(SERVER_EVENT_PROPS, name);

/**
 * Server analytics events (13 §2, D-P6-06): one `analytics_events` row written inside the
 * business transaction, so a rolled-back action never counts. `source = server`,
 * `actor_type = user`, `forward_state = pending` (J-20 applies analytics consent when it
 * forwards, P15). Props are checked against the strict schema in `@tatva/contracts`: an unknown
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
    // Staff and system events (verification_decided, professional_verified) need their own actor
    // rows (D-P7-35); until that writer exists they must not be recorded as a user's action.
    if (SERVER_EVENT_ACTOR[name] !== 'user') {
      throw new Error(`server event ${name} needs a ${SERVER_EVENT_ACTOR[name]} actor`);
    }
    const parsed = SERVER_EVENT_PROPS[name].safeParse(props);
    if (!parsed.success) {
      throw new Error(
        `server event ${name} props invalid: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.code}`).join(', ')}`,
      );
    }
    const data = parsed.data as Record<string, unknown>;
    const entityId = data[SERVER_EVENT_ENTITY[name]];
    await tx.insert(schema.analyticsEvents).values({
      eventId: randomUUID(),
      name,
      schemaVersion: SERVER_EVENT_SCHEMA_VERSION,
      source: 'server',
      actorType: 'user',
      userId: actor.userId,
      role: actor.role,
      entityId: typeof entityId === 'string' ? entityId : null,
      props: data,
      occurredAt: new Date(),
      forwardState: 'pending',
    });
  }
}
