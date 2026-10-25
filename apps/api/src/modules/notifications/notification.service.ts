import { Inject, Injectable } from '@nestjs/common';
import type { Notification, NotificationList, NotificationsQuery } from '@tatva/contracts';
import { UUID_PATTERN } from '@tatva/contracts';
import { type DbHandle, schema } from '@tatva/db';
import { and, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors/api-error';
import type { Tx } from '../../common/database/transaction';
import { DB } from '../../infra/infra.module';
import type { InAppCopy } from './catalogue';

export interface EmitInput {
  userId: string;
  copy: InAppCopy;
  entity?: { type: string; id: string };
  /** 11 §3.2 dedupe key, e.g. `ntf37:{request_id}`; a repeat emit is a no-op. */
  dedupeKey: string;
  actorUserId?: string;
}

/**
 * Notification core (08 §1.16, 11 §1 and §3.1): `emit` writes the in-app row inside the business
 * transaction, so a rolled-back action never notifies. Delivery rows (push, email, SMS) are written
 * here once a channel exists: push needs the devices table (P11, MVP-D-115) and email is cut in
 * the native plan, so in P3 every notification is in-app only (D-P3-33).
 */
@Injectable()
export class NotificationService {
  constructor(@Inject(DB) private readonly db: DbHandle) {}

  /**
   * Writes nothing when the notice comes from a member who is blocked by, or has blocked, the
   * recipient (11 principle 1.14, NQA-06, D-P10-13). System notices carry no actor and always go.
   */
  async emit(tx: Tx, input: EmitInput): Promise<string | null> {
    if (input.actorUserId && input.actorUserId !== input.userId) {
      const blocked = (await tx.execute(sql`
        SELECT 1 FROM blocks
         WHERE (blocker_user_id = ${input.actorUserId} AND blocked_user_id = ${input.userId})
            OR (blocker_user_id = ${input.userId} AND blocked_user_id = ${input.actorUserId})
         LIMIT 1`)) as unknown as unknown[];
      if (blocked.length > 0) return null;
    }
    const [row] = await tx
      .insert(schema.notifications)
      .values({
        userId: input.userId,
        actorUserId: input.actorUserId ?? null,
        eventCode: input.copy.code,
        eventGroup: input.copy.group,
        priority: input.copy.priority,
        title: input.copy.title,
        body: input.copy.body,
        deepLink: input.copy.deepLink,
        entityType: input.entity?.type ?? null,
        entityId: input.entity?.id ?? null,
        dedupeKey: input.dedupeKey,
      })
      .onConflictDoNothing()
      .returning({ id: schema.notifications.id });
    return row?.id ?? null;
  }

  async list(userId: string, query: NotificationsQuery): Promise<NotificationList> {
    const limit = query.limit ?? 20;
    let after: string | null = null;
    if (query.cursor) {
      after = Buffer.from(query.cursor, 'base64url').toString('utf8');
      if (!UUID_PATTERN.test(after)) throw new ApiError('INVALID_CURSOR');
    }
    const rows = await this.db.db
      .select()
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.userId, userId),
          after
            ? sql`(${schema.notifications.createdAt}, ${schema.notifications.id}) <
                (SELECT n.created_at, n.id FROM notifications n WHERE n.id = ${after}::uuid AND n.user_id = ${userId}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(schema.notifications.createdAt), desc(schema.notifications.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const [unread] = await this.db.db
      .select({ n: count() })
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, userId), isNull(schema.notifications.readAt)));
    const stale = await this.staleIds(page);
    return {
      data: page.map((r): Notification => ({
        id: r.id,
        event_code: r.eventCode,
        event_group: r.eventGroup,
        title: r.title,
        body: r.body,
        deep_link: r.deepLink,
        entity_type: r.entityType,
        entity_id: r.entityId,
        read_at: r.readAt?.toISOString() ?? null,
        created_at: r.createdAt.toISOString(),
        stale: stale.has(r.id),
      })),
      next_cursor:
        rows.length > limit && page.length > 0
          ? Buffer.from(page[page.length - 1]!.id).toString('base64url')
          : null,
      unread_count: Number(unread?.n ?? 0),
    };
  }

  /** Marks the caller's rows read; ids that are not the caller's are ignored (no existence leak). */
  async markRead(userId: string, ids: string[] | 'all'): Promise<void> {
    await this.db.db
      .update(schema.notifications)
      .set({ readAt: sql`now()` })
      .where(
        and(
          eq(schema.notifications.userId, userId),
          isNull(schema.notifications.readAt),
          ids === 'all' ? undefined : inArray(schema.notifications.id, ids),
        ),
      );
  }

  /** `stale`: the row's target no longer exists. Entity types are checked as their tables arrive. */
  private async staleIds(rows: (typeof schema.notifications.$inferSelect)[]): Promise<Set<string>> {
    const requestIds = rows
      .filter((r) => r.entityType === 'data_request' && r.entityId)
      .map((r) => r.entityId!);
    if (requestIds.length === 0) return new Set();
    const existing = await this.db.db
      .select({ id: schema.dataRequests.id })
      .from(schema.dataRequests)
      .where(inArray(schema.dataRequests.id, requestIds));
    const found = new Set(existing.map((e) => e.id));
    return new Set(
      rows
        .filter((r) => r.entityType === 'data_request' && r.entityId && !found.has(r.entityId))
        .map((r) => r.id),
    );
  }
}
