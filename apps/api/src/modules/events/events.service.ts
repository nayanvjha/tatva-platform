import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  CLIENT_EVENT_ENTITY,
  CLIENT_EVENT_PROPS,
  type ClientEvent,
  type ClientEventName,
  type EventRejection,
  type EventsBatch,
  type EventsResult,
} from '@tatva/contracts';
import { type DbHandle, schema } from '@tatva/db';

import type { Actor } from '../../common/access/access.guard';
import { analyticsConsented } from '../../common/analytics/consent';
import { ApiError } from '../../common/errors/api-error';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { DB } from '../../infra/infra.module';

const MAX_BYTES = 32 * 1024; // L-32: 32 KB per call
const EVENTS_PER_MIN = 120; // L-32: per session and per IP
const DAY_MS = 86_400_000;

const isClientEvent = (name: string): name is ClientEventName =>
  Object.prototype.hasOwnProperty.call(CLIENT_EVENT_PROPS, name);

/**
 * POST /events (08 §2.15, 13 §1 to §3): client analytics ingestion. Each event gets its own
 * result; only names in the client catalogue and props that pass their strict schema are stored.
 * Rows are kept in `analytics_events`; forwarding (J-20, P15) applies analytics consent. Guest rows
 * are held and never forwarded (13 §3.1).
 */
@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly limits: RateLimitService,
  ) {}

  async ingest(
    batch: EventsBatch,
    actor: Actor | undefined,
    ip: string | undefined,
  ): Promise<EventsResult> {
    if (Buffer.byteLength(JSON.stringify(batch)) > MAX_BYTES)
      throw new ApiError('PAYLOAD_TOO_LARGE');
    const user = actor?.kind === 'user' ? actor : null;
    await this.limit(
      user ? `u:${user.userId}` : `a:${batch.anonymous_id}`,
      ip,
      batch.events.length,
    );

    const now = Date.now();
    const results: EventsResult['results'] = [];
    // D-P15-16: a member's rows follow the analytics consent at write; guests stay held (13 §3.1).
    const forwardState = user
      ? (await analyticsConsented(this.db.db, user.userId))
        ? ('pending' as const)
        : ('never' as const)
      : ('held' as const);
    for (const event of batch.events) {
      const rejection = this.check(event);
      if (rejection) {
        results.push({ event_id: event.event_id, status: 'rejected', error_code: rejection });
        continue;
      }
      const name = event.name as ClientEventName;
      // Clamp to [received - 24 h, received] (08 §2.15): device clocks are not trusted.
      const occurred = Math.min(now, Math.max(now - DAY_MS, Date.parse(event.occurred_at)));
      const entityKey = CLIENT_EVENT_ENTITY[name];
      const entityId = entityKey ? (event.props[entityKey] as string | undefined) : undefined;
      const [row] = await this.db.db
        .insert(schema.analyticsEvents)
        .values({
          eventId: event.event_id,
          name,
          schemaVersion: event.schema_version,
          source: 'client',
          actorType: user ? 'user' : 'guest',
          userId: user?.userId ?? null,
          anonymousId: batch.anonymous_id,
          role: user?.activeRole ?? null,
          entityId: entityId ?? null,
          // Envelope fields without their own column travel with the props (D-P3-34).
          props: {
            ...event.props,
            ...(event.screen_id ? { screen_id: event.screen_id } : {}),
            ...(event.platform ? { platform: event.platform } : {}),
            ...(event.client_session_id ? { client_session_id: event.client_session_id } : {}),
          },
          occurredAt: new Date(occurred),
          forwardState,
        })
        .onConflictDoNothing({ target: schema.analyticsEvents.eventId })
        .returning({ id: schema.analyticsEvents.id });
      results.push(
        row
          ? { event_id: event.event_id, status: 'accepted', error_code: null }
          : { event_id: event.event_id, status: 'rejected', error_code: 'EVENT_DUPLICATE' },
      );
    }
    return { results };
  }

  private check(event: ClientEvent): EventRejection | null {
    if (!isClientEvent(event.name)) return 'EVENT_NOT_ALLOWED';
    if (event.name === 'screen_viewed' && !event.screen_id) return 'EVENT_INVALID';
    return CLIENT_EVENT_PROPS[event.name].safeParse(event.props).success ? null : 'EVENT_INVALID';
  }

  /** L-32: 120 events a minute per session (or anonymous id) and per IP. Fails open: analytics only. */
  private async limit(subject: string, ip: string | undefined, events: number): Promise<void> {
    let counts: number[];
    try {
      counts = await Promise.all([
        this.limits.increment(`ev:${subject}`, 60, events),
        this.limits.increment(`ev:ip:${ip ?? 'unknown'}`, 60, events),
      ]);
    } catch (err) {
      this.logger.error(
        { err: err instanceof Error ? err.message : 'unknown' },
        'event limits unavailable',
      );
      return;
    }
    if (counts.some((c) => c > EVENTS_PER_MIN)) {
      throw new ApiError('RATE_LIMITED', { retry_after_s: 60 }, undefined, { 'Retry-After': '60' });
    }
  }
}
