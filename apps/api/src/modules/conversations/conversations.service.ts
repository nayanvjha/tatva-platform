import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type {
  ConversationCreated,
  ConversationDetail,
  ConversationList,
  ConversationsQuery,
  CreateConversation,
  DeclineEnquiry,
  MarkRead,
  BriefCardPayload,
  DocumentCardPayload,
  EnquiryProjectShare,
  Message,
  MessageList,
  MessagesQuery,
  SendMessage,
} from '@tatva/contracts';
import {
  boardShareRefusal,
  enquiryLimitResetsAt,
  enquiryOutcome,
  isFirstReply,
  ntf18DedupeKey,
  ntf18EnquiryDeclined,
  reenquiryAfter,
  sendRefusal,
  validateCallLink,
  ntf16DedupeKey,
  ntf16NewEnquiry,
  ntf17DedupeKey,
  ntf17NewMessage,
  type ParticipantSide,
} from '@tatva/core';
import { professionalPublicSql, type DbHandle, type schema } from '@tatva/db';
import {
  FIRST_REPLY_STATS_JOB,
  firstReplyStatsJobId,
  type FirstReplyStatsData,
  type Storage,
} from '@tatva/storage';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { decodeCursor, encodeCursor, inputHash } from '../../common/pagination/cursor';
import { ENV, type Env } from '../../config/env';
import { DB, MAINTENANCE_JOBS, STORAGE } from '../../infra/infra.module';
import { NotificationService } from '../notifications/notification.service';
import { SETTING } from '../settings/keys';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SettingsService } from '../settings/settings.service';
import {
  CONVERSATION_JOINS,
  conversationColumns,
  counterpartState,
  firstName,
  loadConversation,
  loadMessage,
  MESSAGE_COLUMNS,
  blockedBetween,
  memberState,
  reportedByMe,
  sideOf,
  toDetail,
  toMessage,
  toSummary,
  withCardCovers,
  type ConversationRow,
  type MessageRow,
  type Runner,
  type Viewer,
} from './conversation-views';
import {
  attachProjectShare,
  loadProjectShare,
  type ProjectShareGates,
} from './enquiry-project-share';

const HOUR_MS = 3_600_000;
/** History page (an estimate, D-P9-33); polls return at most 50 (08 line 1781). */
const HISTORY_PAGE = 30;
const POLL_MAX = 50;
/**
 * A poll's `server_time` trails the database clock by this much, so a message whose transaction
 * started before a poll and committed after it is still returned by the next poll; the app drops
 * the repeats by id (D-P9-43).
 */
const POLL_OVERLAP_S = 10;

/**
 * P9 conversations (08 §2.11, P9-PLAN §5). Every read is scoped to the caller's own
 * conversations in SQL; anything else is 404 (D-P9-24). Message text never reaches the audit
 * log, analytics or notifications (MSG-018).
 */
@Injectable()
export class ConversationsService {
  private readonly cursorKey: Buffer;
  private readonly logger = new Logger(ConversationsService.name);

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(ENV) env: Env,
    private readonly settings: SettingsService,
    private readonly idempotency: IdempotencyService,
    private readonly audit: AuditService,
    private readonly events: ServerEventsService,
    private readonly notifications: NotificationService,
    @Inject(MAINTENANCE_JOBS) private readonly maintenance: Queue<FirstReplyStatsData>,
    private readonly flags: FeatureFlagsService,
  ) {
    // Deployed environments always set the key (env.ts); locally a per-process key keeps
    // cursors working until a restart (D-P9-42).
    this.cursorKey = env.DISCOVERY_CURSOR_KEY
      ? Buffer.from(env.DISCOVERY_CURSOR_KEY, 'base64')
      : randomBytes(32);
  }

  private limits() {
    return this.settings.get(SETTING.messagingLimits.key, SETTING.messagingLimits.schema);
  }

  private viewerOf(actor: UserActor, row: ConversationRow): Viewer {
    const side = sideOf(row, actor.userId);
    // The participant's role must equal the active role (08 §2.11).
    if (actor.activeRole !== side) throw new ApiError('ROLE_REQUIRED', { required_role: side });
    return { userId: actor.userId, side, state: memberState(actor.status) };
  }

  private async participant(runner: Runner, actor: UserActor, id: string, lock = false) {
    const row = await loadConversation(runner, id, actor.userId, lock);
    if (!row) throw new ApiError('NOT_FOUND');
    return { row, viewer: this.viewerOf(actor, row) };
  }

  // ---------------------------------------------------------------------------------------------
  // POST /conversations

  async create(
    actor: UserActor,
    body: CreateConversation,
    idempotencyKey: string | undefined,
  ): Promise<{ status: number; body: ConversationCreated; replayed: boolean }> {
    const limits = await this.limits();
    // P2.5: sharing a project with the enquiry is behind its own switch (a legal gate, seed 141)
    // and the project spine; the board and plan parts also follow their own share switches.
    const gates = body.project_share ? await this.projectShareGates() : null;
    return this.db.db.transaction((tx) =>
      this.idempotency.run(
        tx,
        { userId: actor.userId, scope: 'POST /conversations', key: idempotencyKey, body },
        async () => {
          const result = await this.startEnquiry(tx, actor, body, limits, gates);
          return {
            status: result.status,
            resourceType: 'message',
            resourceId: result.messageId,
            body: result.body,
          };
        },
        async (_type, messageId) => {
          const message = await loadMessage(tx, messageId);
          const { row, viewer } = await this.participant(tx, actor, message.conversation_id);
          return {
            conversation: await toDetail(row, viewer, this.storage, limits.reenquiry_after_days),
            message: toMessage(message, actor.userId),
          };
        },
      ),
    );
  }

  private async projectShareGates(): Promise<ProjectShareGates> {
    await this.flags.assertOn('enquiry_project_share');
    return {
      boards: await this.flags.isOn('sharing'),
      plans: await this.flags.isOn('plan_generation'),
    };
  }

  /** P2.5: `GET /conversations/:id/project-shares/:shareId`, for either participant. */
  async projectShare(
    actor: UserActor,
    conversationId: string,
    shareId: string,
  ): Promise<EnquiryProjectShare> {
    await this.flags.assertOn('enquiry_project_share');
    return loadProjectShare(this.db.db, actor.userId, conversationId, shareId);
  }

  private async startEnquiry(
    tx: Tx,
    actor: UserActor,
    body: CreateConversation,
    limits: Awaited<ReturnType<ConversationsService['limits']>>,
    gates: ProjectShareGates | null = null,
  ) {
    const me = actor.userId;
    const [pro] = (await tx.execute(sql`
      SELECT pr.id, pr.user_id, pr.display_name,
             ${sql.raw(professionalPublicSql('pr', 'pu'))} AS public
        FROM professionals pr JOIN users pu ON pu.id = pr.user_id
       WHERE pr.id = ${body.professional_id}`)) as unknown as {
      id: string;
      user_id: string;
      display_name: string;
      public: boolean;
    }[];
    if (!pro) throw new ApiError('NOT_FOUND');
    if (pro.user_id === me) throw new ApiError('SELF_TARGET');
    if (!pro.public) throw new ApiError('PRO_NOT_ACCEPTING');
    // SAFETY-003: no enquiry across a block, either way, and the answer never says which way.
    if (await blockedBetween(tx, me, pro.user_id)) throw new ApiError('BLOCKED');
    await this.checkActive(tx, 'categories', "status = 'active'", body.category_id, 'category_id');
    await this.checkActive(tx, 'localities', 'active', body.locality_id, 'locality_id');
    const text = body.first_message.body;
    if (text.length < limits.min_first_message_chars) {
      throw new ApiError('VALIDATION_FAILED', {
        field: 'first_message.body',
        rule: 'too_short',
        min: limits.min_first_message_chars,
      });
    }

    // One writer per pair at a time, so two first enquiries cannot race the unique index.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`conv:${me}:${pro.id}`}))`);
    const [existing] = (await tx.execute(sql`
      SELECT id, status, declined_at FROM conversations
       WHERE homeowner_user_id = ${me} AND professional_id = ${pro.id} FOR UPDATE`)) as unknown as {
      id: string;
      status: ConversationRow['status'];
      declined_at: string | null;
    }[];
    const now = await this.dbNow(tx);
    const outcome = enquiryOutcome(
      existing
        ? {
            status: existing.status,
            declinedAt: existing.declined_at ? new Date(existing.declined_at) : null,
          }
        : null,
      now,
      limits.reenquiry_after_days,
    );
    if (outcome.action === 'refuse') {
      throw new ApiError('CONVERSATION_CLOSED', {
        reason: outcome.reason,
        reenquiry_after: outcome.reenquiryAfter?.toISOString() ?? null,
      });
    }
    if (outcome.action !== 'append')
      await this.checkEnquiryLimit(tx, me, now, limits.enquiries_per_24h);
    await this.checkMessageRate(tx, me, now, limits.messages_per_hour);

    let conversationId: string;
    if (outcome.action === 'create') {
      const [row] = (await tx.execute(sql`
        INSERT INTO conversations (homeowner_user_id, professional_id, category_id, locality_id)
        VALUES (${me}, ${pro.id}, ${body.category_id ?? null}, ${body.locality_id ?? null})
        RETURNING id`)) as unknown as { id: string }[];
      conversationId = row!.id;
    } else {
      conversationId = existing!.id;
    }
    if (outcome.action === 'reopen') {
      await tx.execute(sql`
        UPDATE conversations
           SET status = 'new', reopened_at = now(), declined_at = NULL, declined_reason_code = NULL,
               declined_note = NULL, first_reply_at = NULL,
               category_id = coalesce(${body.category_id ?? null}::uuid, category_id),
               locality_id = coalesce(${body.locality_id ?? null}::uuid, locality_id)
         WHERE id = ${conversationId}`);
      await this.systemLine(tx, conversationId, { type: 'enquiry_reopened' });
    }
    const messageId = await this.insertText(
      tx,
      conversationId,
      me,
      text,
      body.first_message.client_msg_id,
    );
    const [ho] = (await tx.execute(sql`SELECT name FROM users WHERE id = ${me}`)) as unknown as {
      name: string | null;
    }[];
    // P2.5: the shared project card follows the first message, in the same transaction, so the
    // enquiry and what it shares exist together or not at all.
    let lastId = messageId;
    if (body.project_share && gates) {
      const shared = await attachProjectShare(tx, {
        me,
        conversationId,
        input: body.project_share,
        senderFirstName: firstName(ho?.name ?? null),
        gates,
      });
      lastId = shared.messageId;
    }
    await tx.execute(sql`
      UPDATE conversations SET last_message_at = now(), homeowner_last_read_message_id = ${lastId}
       WHERE id = ${conversationId}`);

    if (outcome.action === 'append') {
      await this.notifyMessage(
        tx,
        conversationId,
        pro.user_id,
        'professional',
        ho?.name ?? firstName(null),
        me,
      );
    } else {
      // The push names the homeowner by first name and the enquiry's category and area only
      // (D-P11-03); never the message text.
      const [about] = (await tx.execute(sql`
        SELECT cat.name AS category, loc.name AS locality FROM conversations c
          LEFT JOIN categories cat ON cat.id = c.category_id
          LEFT JOIN localities loc ON loc.id = c.locality_id
         WHERE c.id = ${conversationId}`)) as unknown as {
        category: string | null;
        locality: string | null;
      }[];
      await this.notifications.emit(tx, {
        userId: pro.user_id,
        copy: ntf16NewEnquiry(firstName(ho?.name ?? null), conversationId),
        entity: { type: 'conversation', id: conversationId },
        dedupeKey: ntf16DedupeKey(conversationId, messageId),
        actorUserId: me,
        push: {
          code: 'NTF-16',
          homeownerFirstName: firstName(ho?.name ?? null),
          category: about?.category ?? null,
          locality: about?.locality ?? null,
        },
      });
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action:
          outcome.action === 'create' ? 'conversation.enquiry_created' : 'conversation.reopened',
        entityType: 'conversation',
        entityId: conversationId,
        after: {
          professional_id: pro.id,
          category_id: body.category_id ?? null,
          locality_id: body.locality_id ?? null,
        },
      });
    }
    const { row, viewer } = await this.participant(tx, actor, conversationId);
    await this.events.write(tx, { userId: me, role: 'homeowner' }, 'enquiry_created', {
      conversation_id: conversationId,
      professional_id: pro.id,
      category_id: row.category?.id ?? null,
      locality_id: row.locality?.id ?? null,
      is_new_conversation: outcome.action === 'create',
      attachment_count: 0,
      ...(body.origin ? { origin: body.origin } : {}),
    });
    const message = toMessage(await loadMessage(tx, messageId), me);
    return {
      status: outcome.action === 'append' ? 200 : 201,
      messageId,
      body: {
        conversation: await toDetail(row, viewer, this.storage, limits.reenquiry_after_days),
        message,
      },
    };
  }

  private async checkActive(
    tx: Tx,
    table: 'categories' | 'localities',
    activeSql: string,
    id: string | undefined,
    field: string,
  ) {
    if (!id) return;
    const rows = await tx.execute(
      sql`SELECT 1 FROM ${sql.raw(table)} WHERE id = ${id} AND ${sql.raw(activeSql)}`,
    );
    if (rows.length === 0) throw new ApiError('VALIDATION_FAILED', { field, rule: 'not_active' });
  }

  private async dbNow(runner: Runner): Promise<Date> {
    const [row] = (await runner.execute(sql`SELECT now() AS now`)) as unknown as { now: string }[];
    return new Date(row!.now);
  }

  /** L-18: new or reopened enquiries in the rolling 24 hours (D-P9-15, MVP-D-060). */
  private async checkEnquiryLimit(tx: Tx, me: string, now: Date, limit: number) {
    const rows = (await tx.execute(sql`
      SELECT greatest(created_at, coalesce(reopened_at, created_at)) AS started
        FROM conversations
       WHERE homeowner_user_id = ${me}
         AND (created_at > now() - interval '24 hours' OR reopened_at > now() - interval '24 hours')`)) as unknown as {
      started: string;
    }[];
    if (rows.length < limit) return;
    const resetsAt = enquiryLimitResetsAt(
      rows.map((r) => new Date(r.started)),
      now,
    );
    const retryAfterS = Math.max(1, Math.ceil((resetsAt.getTime() - now.getTime()) / 1000));
    throw new ApiError(
      'ENQUIRY_LIMIT',
      { retry_after_s: retryAfterS, resets_at: resetsAt.toISOString(), limit },
      undefined,
      { 'Retry-After': String(retryAfterS) },
    );
  }

  /** L-20: messages sent in the last hour, counted from the table (`messages_sender_idx`). */
  async checkMessageRate(runner: Runner, me: string, now: Date, limit: number) {
    const [row] = (await runner.execute(sql`
      SELECT count(*)::int AS n, min(created_at) AS oldest FROM messages
       WHERE sender_user_id = ${me} AND created_at > now() - interval '1 hour'`)) as unknown as {
      n: number;
      oldest: string | null;
    }[];
    if (Number(row?.n ?? 0) < limit) return;
    const until = new Date(row!.oldest!).getTime() + HOUR_MS;
    const retryAfterS = Math.max(1, Math.ceil((until - now.getTime()) / 1000));
    throw new ApiError('RATE_LIMITED', { retry_after_s: retryAfterS }, undefined, {
      'Retry-After': String(retryAfterS),
    });
  }

  /** Inserts a text message; each insert takes its own clock time so order follows writes. */
  async insertText(
    tx: Tx,
    conversationId: string,
    sender: string,
    body: string,
    clientMsgId: string,
    kind: 'text' | 'call_link' = 'text',
  ) {
    const rows = (await tx.execute(sql`
      INSERT INTO messages (conversation_id, sender_user_id, kind, body, client_msg_id, created_at)
      VALUES (${conversationId}, ${sender}, ${kind}::message_kind, ${body}, ${clientMsgId}, clock_timestamp())
      ON CONFLICT (sender_user_id, client_msg_id) WHERE client_msg_id IS NOT NULL DO NOTHING
      RETURNING id`)) as unknown as { id: string }[];
    // The same client_msg_id under another Idempotency-Key: the message already exists.
    if (rows.length === 0)
      throw new ApiError('VALIDATION_FAILED', { field: 'client_msg_id', rule: 'reused' });
    return rows[0]!.id;
  }

  async systemLine(tx: Tx, conversationId: string, event: { type: string; reason_code?: string }) {
    await tx.execute(sql`
      INSERT INTO messages (conversation_id, kind, system_event, created_at)
      VALUES (${conversationId}, 'system', ${JSON.stringify(event)}::jsonb, clock_timestamp())`);
  }

  // ---------------------------------------------------------------------------------------------
  // MB-3 board shares (prompt 04 section 8.4): the boards module posts cards through these two
  // methods so read markers, inbox order, rate limits and refusals stay in one place.

  /**
   * The conversation a board is shared into, locked for the share transaction. A non-participant
   * and every P9 send refusal answer 422 BOARD_SHARE_TARGET_INVALID with the reason; a member in
   * the other role answers ROLE_REQUIRED, as a send would.
   */
  async shareTarget(tx: Tx, actor: UserActor, id: string) {
    const row = await loadConversation(tx, id, actor.userId, true);
    if (!row) throw new ApiError('BOARD_SHARE_TARGET_INVALID', { reason: 'not_participant' });
    const side = sideOf(row, actor.userId);
    const refusal = boardShareRefusal({
      status: row.status,
      side,
      activeRole: actor.activeRole,
      senderState: memberState(actor.status),
      counterpartState: counterpartState(row, side),
      blocked: row.blocked,
    });
    if (refusal?.code === 'ROLE_REQUIRED') {
      throw new ApiError('ROLE_REQUIRED', { required_role: refusal.requiredRole });
    }
    if (refusal) throw new ApiError('BOARD_SHARE_TARGET_INVALID', { reason: refusal.reason });
    return { row, side };
  }

  /**
   * Inserts the `board` card (and the optional covering note as a text message after it), moves
   * the sender's read marker and the inbox order, and leaves the NTF-17 row for the other side.
   * The card is never a first reply (D-MB3-06).
   */
  async insertBoardCard(
    tx: Tx,
    row: ConversationRow,
    side: ParticipantSide,
    me: string,
    card: schema.BoardCardSnapshot,
    note: string | undefined,
  ): Promise<string> {
    const limits = await this.limits();
    const now = await this.dbNow(tx);
    await this.checkMessageRate(tx, me, now, limits.messages_per_hour);
    const [inserted] = (await tx.execute(sql`
      INSERT INTO messages (conversation_id, sender_user_id, kind, card, client_msg_id, created_at)
      VALUES (${row.id}, ${me}, 'board', ${JSON.stringify(card)}::jsonb, ${randomUUID()}, clock_timestamp())
      RETURNING id`)) as unknown as { id: string }[];
    const cardId = inserted!.id;
    const last = note ? await this.insertText(tx, row.id, me, note, randomUUID()) : cardId;
    const marker = sql.raw(
      side === 'homeowner' ? 'homeowner_last_read_message_id' : 'professional_last_read_message_id',
    );
    await tx.execute(sql`
      UPDATE conversations SET last_message_at = now(), ${marker} = ${last} WHERE id = ${row.id}`);
    const recipientSide: ParticipantSide = side === 'homeowner' ? 'professional' : 'homeowner';
    const recipientUserId = recipientSide === 'homeowner' ? row.homeowner_user_id : row.pro_user_id;
    const senderName = side === 'homeowner' ? (row.ho_name ?? firstName(null)) : row.display_name;
    await this.notifyMessage(tx, row.id, recipientUserId, recipientSide, senderName, me);
    return cardId;
  }

  /**
   * TB-3 (D-TB-29, D-TB-30, D-TB-32; seam with Track B): a homeowner shares a design brief into one of
   * their conversations. The same refusals as a board share (`shareTarget`), the same rate limit,
   * read marker, inbox order and NTF-17 notice as a board card; the card is a snapshot frozen now.
   * `markSent` runs in the same transaction so the brief version is locked exactly when the card
   * exists. Idempotent on the key. Answers the message as this client reads it (D-TB-31).
   */
  async shareBrief(
    actor: UserActor,
    conversationId: string,
    snapshot: Omit<BriefCardPayload, 'run_deleted'>,
    markSent: (tx: Tx, info: { conversationId: string; professionalName: string }) => Promise<void>,
    key: string | undefined,
  ): Promise<{ status: number; body: Message; replayed: boolean }> {
    const me = actor.userId;
    return this.db.db.transaction((tx) =>
      this.idempotency.run(
        tx,
        {
          userId: me,
          scope: 'POST /ai/runs/:id/share',
          key,
          body: {
            run: snapshot.run_id,
            version: snapshot.version,
            conversation_id: conversationId,
          },
        },
        async () => {
          const { row, side } = await this.shareTarget(tx, actor, conversationId);
          const limits = await this.limits();
          const now = await this.dbNow(tx);
          await this.checkMessageRate(tx, me, now, limits.messages_per_hour);
          const [inserted] = (await tx.execute(sql`
            INSERT INTO messages (conversation_id, sender_user_id, kind, card, client_msg_id, created_at)
            VALUES (${row.id}, ${me}, 'brief', ${JSON.stringify(snapshot)}::jsonb, ${randomUUID()}, clock_timestamp())
            RETURNING id`)) as unknown as { id: string }[];
          const messageId = inserted!.id;
          const marker = sql.raw(
            side === 'homeowner'
              ? 'homeowner_last_read_message_id'
              : 'professional_last_read_message_id',
          );
          await tx.execute(sql`
            UPDATE conversations SET last_message_at = now(), ${marker} = ${messageId} WHERE id = ${row.id}`);
          const recipientSide: ParticipantSide =
            side === 'homeowner' ? 'professional' : 'homeowner';
          const recipientUserId =
            recipientSide === 'homeowner' ? row.homeowner_user_id : row.pro_user_id;
          const senderName =
            side === 'homeowner' ? (row.ho_name ?? firstName(null)) : row.display_name;
          await this.notifyMessage(tx, row.id, recipientUserId, recipientSide, senderName, me);
          await markSent(tx, { conversationId: row.id, professionalName: row.display_name });
          return {
            status: 201,
            resourceType: 'message',
            resourceId: messageId,
            body: toMessage(await loadMessage(tx, messageId), me),
          };
        },
        async (_type, id) => toMessage(await loadMessage(tx, id), me),
      ),
    );
  }

  /**
   * TB-11 (D-TB-104): a professional sends one of their documents into the conversation. The same
   * refusals as a board share (`shareTarget`), rate limit, read marker, inbox order and NTF-17 notice
   * as a brief card; the card is a snapshot frozen now. `markSent` runs in the same transaction with
   * the new message id, so the document is locked exactly when the card exists. Idempotent on the key.
   */
  async shareDocument(
    actor: UserActor,
    conversationId: string,
    snapshot: DocumentCardPayload,
    markSent: (tx: Tx, messageId: string) => Promise<void>,
    key: string | undefined,
  ): Promise<{ status: number; body: Message; replayed: boolean }> {
    const me = actor.userId;
    return this.db.db.transaction((tx) =>
      this.idempotency.run(
        tx,
        {
          userId: me,
          scope: 'POST /pro-documents/:id/send',
          key,
          body: { document: snapshot.document_id, conversation_id: conversationId },
        },
        async () => {
          const { row, side } = await this.shareTarget(tx, actor, conversationId);
          const limits = await this.limits();
          const now = await this.dbNow(tx);
          await this.checkMessageRate(tx, me, now, limits.messages_per_hour);
          const [inserted] = (await tx.execute(sql`
            INSERT INTO messages (conversation_id, sender_user_id, kind, card, client_msg_id, created_at)
            VALUES (${row.id}, ${me}, 'document', ${JSON.stringify(snapshot)}::jsonb, ${randomUUID()}, clock_timestamp())
            RETURNING id`)) as unknown as { id: string }[];
          const messageId = inserted!.id;
          const marker = sql.raw(
            side === 'homeowner'
              ? 'homeowner_last_read_message_id'
              : 'professional_last_read_message_id',
          );
          await tx.execute(sql`
            UPDATE conversations SET last_message_at = now(), ${marker} = ${messageId} WHERE id = ${row.id}`);
          const recipientSide: ParticipantSide =
            side === 'homeowner' ? 'professional' : 'homeowner';
          const recipientUserId =
            recipientSide === 'homeowner' ? row.homeowner_user_id : row.pro_user_id;
          const senderName =
            side === 'homeowner' ? (row.ho_name ?? firstName(null)) : row.display_name;
          await this.notifyMessage(tx, row.id, recipientUserId, recipientSide, senderName, me);
          await markSent(tx, messageId);
          return {
            status: 201,
            resourceType: 'message',
            resourceId: messageId,
            body: toMessage(await loadMessage(tx, messageId), me),
          };
        },
        async (_type, id) => toMessage(await loadMessage(tx, id), me),
      ),
    );
  }

  /**
   * BF-140 (DS-061): a homeowner sends a Plan Studio plan into one of their conversations. The same
   * refusals as a board share (`shareTarget`), rate limit, read marker, inbox order and NTF-17 notice
   * as a document card. `make` runs in the same transaction after the checks: it creates (or reuses)
   * the plan's conversation share and returns the card snapshot and the plain line an older app shows.
   * The optional covering note follows as a text message. Idempotent on the key.
   */
  async sharePlan(
    actor: UserActor,
    conversationId: string,
    planId: string,
    make: (
      tx: Tx,
      info: { conversationId: string; senderFirstName: string },
    ) => Promise<{ card: Record<string, unknown>; fallback: string }>,
    note: string | undefined,
    key: string | undefined,
  ): Promise<{ status: number; body: Message; replayed: boolean }> {
    return this.shareCard(
      actor,
      conversationId,
      { kind: 'plan', scope: 'POST /plans/:id/send', subject: { plan: planId } },
      make,
      note,
      key,
    );
  }

  /**
   * EC-018 (D-EC-1804): a homeowner sends one room redesign version into a conversation, as a plan
   * (`sharePlan`): the same refusals, limits, read marker and notice. The `redesign` message keeps
   * the snapshot in `card` and the plain line in `body`; every app shows the line for now.
   */
  async shareRedesign(
    actor: UserActor,
    conversationId: string,
    versionId: string,
    make: (
      tx: Tx,
      info: { conversationId: string; senderFirstName: string },
    ) => Promise<{ card: Record<string, unknown>; fallback: string }>,
    note: string | undefined,
    key: string | undefined,
  ): Promise<{ status: number; body: Message; replayed: boolean }> {
    return this.shareCard(
      actor,
      conversationId,
      {
        kind: 'redesign',
        scope: 'POST /rooms/versions/:versionId/send',
        subject: { version: versionId },
      },
      make,
      note,
      key,
    );
  }

  private async shareCard(
    actor: UserActor,
    conversationId: string,
    what: { kind: 'plan' | 'redesign'; scope: string; subject: Record<string, string> },
    make: (
      tx: Tx,
      info: { conversationId: string; senderFirstName: string },
    ) => Promise<{ card: Record<string, unknown>; fallback: string }>,
    note: string | undefined,
    key: string | undefined,
  ): Promise<{ status: number; body: Message; replayed: boolean }> {
    const me = actor.userId;
    return this.db.db.transaction((tx) =>
      this.idempotency.run(
        tx,
        {
          userId: me,
          scope: what.scope,
          key,
          body: { ...what.subject, conversation_id: conversationId, note: note ?? null },
        },
        async () => {
          const { row, side } = await this.shareTarget(tx, actor, conversationId);
          if (side !== 'homeowner')
            throw new ApiError('ROLE_REQUIRED', { required_role: 'homeowner' });
          const limits = await this.limits();
          const now = await this.dbNow(tx);
          await this.checkMessageRate(tx, me, now, limits.messages_per_hour);
          const senderName = row.ho_name ?? firstName(null);
          const { card, fallback } = await make(tx, {
            conversationId: row.id,
            senderFirstName: firstName(senderName),
          });
          const [inserted] = (await tx.execute(sql`
            INSERT INTO messages (conversation_id, sender_user_id, kind, body, card, client_msg_id, created_at)
            VALUES (${row.id}, ${me}, ${what.kind}::message_kind, ${fallback}, ${JSON.stringify(card)}::jsonb,
                    ${randomUUID()}, clock_timestamp())
            RETURNING id`)) as unknown as { id: string }[];
          const messageId = inserted!.id;
          const last = note ? await this.insertText(tx, row.id, me, note, randomUUID()) : messageId;
          await tx.execute(sql`
            UPDATE conversations SET last_message_at = now(), homeowner_last_read_message_id = ${last}
             WHERE id = ${row.id}`);
          await this.notifyMessage(tx, row.id, row.pro_user_id, 'professional', senderName, me);
          return {
            status: 201,
            resourceType: 'message',
            resourceId: messageId,
            body: toMessage(await loadMessage(tx, messageId), me),
          };
        },
        async (_type, id) => toMessage(await loadMessage(tx, id), me),
      ),
    );
  }

  /**
   * NTF-17 to the other participant (D-P9-18): keyed by the first message they have not read, so
   * a burst leaves one unread row per conversation; a new row comes only after they read.
   */
  async notifyMessage(
    tx: Tx,
    conversationId: string,
    recipientUserId: string,
    recipientSide: ParticipantSide,
    senderName: string,
    senderUserId: string,
  ) {
    const marker =
      recipientSide === 'homeowner'
        ? sql.raw('c.homeowner_last_read_message_id')
        : sql.raw('c.professional_last_read_message_id');
    const [first] = (await tx.execute(sql`
      SELECT m.id FROM conversations c
        JOIN messages m ON m.conversation_id = c.id
        LEFT JOIN messages mk ON mk.id = ${marker}
       WHERE c.id = ${conversationId} AND m.sender_user_id = ${senderUserId}
         AND (mk.id IS NULL OR (m.created_at, m.id) > (mk.created_at, mk.id))
       ORDER BY m.created_at, m.id LIMIT 1`)) as unknown as { id: string }[];
    if (!first) return;
    const [unread] = (await tx.execute(sql`
      SELECT count(*)::int AS n FROM conversations c
        JOIN messages m ON m.conversation_id = c.id
        LEFT JOIN messages mk ON mk.id = ${marker}
       WHERE c.id = ${conversationId} AND m.sender_user_id = ${senderUserId}
         AND m.moderation_hidden_at IS NULL
         AND (mk.id IS NULL OR (m.created_at, m.id) > (mk.created_at, mk.id))`)) as unknown as {
      n: number;
    }[];
    await this.notifications.emit(tx, {
      userId: recipientUserId,
      copy: ntf17NewMessage(senderName, conversationId),
      entity: { type: 'conversation', id: conversationId },
      dedupeKey: ntf17DedupeKey(conversationId, first.id),
      actorUserId: senderUserId,
      // A homeowner is named by first name in a push, a professional by display name (D-P11-03).
      push: {
        code: 'NTF-17',
        senderLabel: recipientSide === 'professional' ? firstName(senderName) : senderName,
        unread: Math.max(1, unread?.n ?? 1),
      },
    });
  }

  // ---------------------------------------------------------------------------------------------
  // GET /conversations

  async list(actor: UserActor, query: ConversationsQuery): Promise<ConversationList> {
    const side: ParticipantSide = actor.activeRole ?? 'homeowner';
    const filter = query.filter ?? 'all';
    if (filter === 'consultations') {
      throw new ApiError('VALIDATION_FAILED', { field: 'filter', rule: 'consultations_cut' });
    }
    if (filter === 'new' && side !== 'professional') {
      throw new ApiError('VALIDATION_FAILED', { field: 'filter', rule: 'professional_only' });
    }
    const me = actor.userId;
    const limit = query.limit ?? 20;
    const mine = side === 'homeowner' ? sql`c.homeowner_user_id = ${me}` : sql`pr.user_id = ${me}`;
    const hash = inputHash({ side, filter });
    const after = query.cursor ? decodeCursor(this.cursorKey, query.cursor, hash) : null;

    let where = sql`${mine}`;
    let order;
    if (filter === 'new') {
      where = sql`${where} AND c.status = 'new'`;
      order = sql`coalesce(c.reopened_at, c.created_at), c.id`;
      if (after) {
        where = sql`${where} AND (coalesce(c.reopened_at, c.created_at), c.id) >
                                 (${after.k[0] as string}::timestamptz, ${after.id}::uuid)`;
      }
    } else {
      order = sql`coalesce(c.last_message_at, c.created_at) DESC, c.id DESC`;
      if (after) {
        where = sql`${where} AND (coalesce(c.last_message_at, c.created_at), c.id) <
                                 (${after.k[0] as string}::timestamptz, ${after.id}::uuid)`;
      }
    }
    const rows = (await this.db.db.execute(sql`
      SELECT ${conversationColumns(me)},
             to_char(coalesce(${filter === 'new' ? sql.raw('c.reopened_at') : sql.raw('c.last_message_at')}, c.created_at)
                     AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sort_at
      ${CONVERSATION_JOINS}
      WHERE ${where}
      ORDER BY ${order}
      LIMIT ${limit + 1}`)) as unknown as (ConversationRow & { sort_at: string })[];
    const page = rows.slice(0, limit);
    const viewer: Viewer = { userId: me, side, state: memberState(actor.status) };
    const data = await Promise.all(page.map((r) => toSummary(r, viewer, this.storage)));
    const last = page.at(-1);
    const [meta] = (await this.db.db.execute(sql`
      SELECT count(*) FILTER (WHERE EXISTS (
               SELECT 1 FROM messages um
                 LEFT JOIN messages mk ON mk.id = ${side === 'homeowner' ? sql.raw('c.homeowner_last_read_message_id') : sql.raw('c.professional_last_read_message_id')}
                WHERE um.conversation_id = c.id AND um.moderation_hidden_at IS NULL
                  AND um.sender_user_id IS DISTINCT FROM ${me}
                  AND (mk.id IS NULL OR (um.created_at, um.id) > (mk.created_at, mk.id))))::int AS unread,
             count(*) FILTER (WHERE c.status = 'new')::int AS new_total
        FROM conversations c JOIN professionals pr ON pr.id = c.professional_id
       WHERE ${mine}`)) as unknown as { unread: number; new_total: number }[];
    return {
      data,
      next_cursor:
        rows.length > limit && last
          ? encodeCursor(this.cursorKey, { k: [last.sort_at], id: last.id }, hash)
          : null,
      meta: {
        unread_conversations: Number(meta?.unread ?? 0),
        new_total: side === 'professional' ? Number(meta?.new_total ?? 0) : null,
      },
    };
  }

  // ---------------------------------------------------------------------------------------------
  // GET /conversations/{id}

  async get(actor: UserActor, id: string): Promise<ConversationDetail> {
    const { row, viewer } = await this.participant(this.db.db, actor, id);
    const limits = await this.limits();
    return toDetail(row, viewer, this.storage, limits.reenquiry_after_days);
  }

  // ---------------------------------------------------------------------------------------------
  // GET /conversations/{id}/messages

  async messages(actor: UserActor, id: string, query: MessagesQuery): Promise<MessageList> {
    await this.participant(this.db.db, actor, id);
    const me = actor.userId;
    const [clock] = (await this.db.db.execute(
      sql`SELECT ${sql.raw(`to_char((now() - interval '${POLL_OVERLAP_S} seconds') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`)} AS t`,
    )) as unknown as { t: string }[];
    const serverTime = clock!.t;

    if (query.since) {
      const rows = (await this.db.db.execute(sql`
        SELECT ${MESSAGE_COLUMNS}, ${reportedByMe(me)} FROM messages m
         WHERE m.conversation_id = ${id} AND m.created_at > ${query.since}::timestamptz
         ORDER BY m.created_at, m.id
         LIMIT ${Math.min(query.limit ?? POLL_MAX, POLL_MAX)}`)) as unknown as MessageRow[];
      return {
        data: await withCardCovers(
          rows,
          rows.map((r) => toMessage(r, me)),
          this.storage,
        ),
        next_cursor: null,
        server_time: serverTime,
      };
    }

    const limit = query.limit ?? HISTORY_PAGE;
    const hash = inputHash({ conversation: id });
    const after = query.cursor ? decodeCursor(this.cursorKey, query.cursor, hash) : null;
    const before = after
      ? sql`AND (m.created_at, m.id) < (${after.k[0] as string}::timestamptz, ${after.id}::uuid)`
      : sql``;
    const rows = (await this.db.db.execute(sql`
      SELECT ${MESSAGE_COLUMNS}, ${reportedByMe(me)},
             to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sort_at
        FROM messages m
       WHERE m.conversation_id = ${id} ${before}
       ORDER BY m.created_at DESC, m.id DESC
       LIMIT ${limit + 1}`)) as unknown as (MessageRow & { sort_at: string })[];
    const page = rows.slice(0, limit);
    const oldest = page.at(-1);
    const ordered = [...page].reverse();
    return {
      // Newest page first; rows oldest first within the page (08 line 1785).
      data: await withCardCovers(
        ordered,
        ordered.map((r) => toMessage(r, me)),
        this.storage,
      ),
      next_cursor:
        rows.length > limit && oldest
          ? encodeCursor(this.cursorKey, { k: [oldest.sort_at], id: oldest.id }, hash)
          : null,
      server_time: serverTime,
    };
  }

  // ---------------------------------------------------------------------------------------------
  // POST /conversations/{id}/read

  async markRead(actor: UserActor, id: string, body: MarkRead): Promise<void> {
    await this.db.db.transaction(async (tx) => {
      const { viewer } = await this.participant(tx, actor, id, true);
      const [message] = (await tx.execute(sql`
        SELECT id FROM messages WHERE id = ${body.last_read_message_id} AND conversation_id = ${id}`)) as unknown as {
        id: string;
      }[];
      if (!message) {
        throw new ApiError('VALIDATION_FAILED', {
          field: 'last_read_message_id',
          rule: 'not_in_conversation',
        });
      }
      const column = sql.raw(
        viewer.side === 'homeowner'
          ? 'homeowner_last_read_message_id'
          : 'professional_last_read_message_id',
      );
      // Forward only: the marker never moves back to an earlier message (08 line 1821).
      await tx.execute(sql`
        UPDATE conversations c SET ${column} = ${message.id}
         WHERE c.id = ${id}
           AND (c.${column} IS NULL OR (SELECT (n.created_at, n.id) > (o.created_at, o.id)
                                          FROM messages n, messages o
                                         WHERE n.id = ${message.id} AND o.id = c.${column}))`);
      // The caller's unread NTF-16 and NTF-17 rows for this conversation (D-P9-17).
      await tx.execute(sql`
        UPDATE notifications SET read_at = now()
         WHERE user_id = ${actor.userId} AND entity_type = 'conversation' AND entity_id = ${id}
           AND event_code IN ('NTF-16', 'NTF-17') AND read_at IS NULL`);
    });
  }

  // ---------------------------------------------------------------------------------------------
  // POST /conversations/{id}/messages (MSG-003, MSG-009, MSG-011; P12 call links)

  async send(
    actor: UserActor,
    id: string,
    body: SendMessage,
  ): Promise<{ message: Message; replayed: boolean }> {
    const limits = await this.limits();
    const kind = body.kind ?? 'text';
    const result = await this.db.db.transaction(async (tx) => {
      const { row, viewer } = await this.participant(tx, actor, id, true);
      const me = actor.userId;

      // A replay of the same client_msg_id returns the stored message and does nothing else
      // (08 line 1803): no event, no notification (13 line 308).
      const [seen] = (await tx.execute(sql`
        SELECT id, conversation_id FROM messages
         WHERE sender_user_id = ${me} AND client_msg_id = ${body.client_msg_id}`)) as unknown as {
        id: string;
        conversation_id: string;
      }[];
      if (seen) {
        if (seen.conversation_id !== id) {
          throw new ApiError('VALIDATION_FAILED', { field: 'client_msg_id', rule: 'reused' });
        }
        return {
          message: toMessage(await loadMessage(tx, seen.id), me),
          replayed: true,
          firstReplyOf: null as string | null,
        };
      }

      const refusal = sendRefusal({
        status: row.status,
        side: viewer.side,
        activeRole: actor.activeRole,
        senderState: viewer.state,
        counterpartState: counterpartState(row, viewer.side),
        blocked: row.blocked,
        kind,
      });
      if (refusal) {
        if (refusal.code === 'ROLE_REQUIRED') {
          throw new ApiError('ROLE_REQUIRED', { required_role: refusal.requiredRole });
        }
        if (refusal.code === 'CONVERSATION_CLOSED') {
          const after =
            refusal.reason === 'declined' && viewer.side === 'homeowner' && row.declined_at
              ? reenquiryAfter(new Date(row.declined_at), limits.reenquiry_after_days).toISOString()
              : null;
          throw new ApiError('CONVERSATION_CLOSED', {
            reason: refusal.reason,
            reenquiry_after: after,
          });
        }
        throw new ApiError(refusal.code);
      }

      // P12 (CONSULT-006, D-P12-04): validated, never fetched, never logged.
      let text: string;
      if (body.kind === 'call_link') {
        const hosts = await this.settings.get(
          SETTING.callLinkHosts.key,
          SETTING.callLinkHosts.schema,
        );
        const result = validateCallLink(body.url, hosts);
        if (!result.ok) throw new ApiError('CALL_LINK_INVALID', { rule: result.rule });
        text = result.url;
      } else {
        text = body.body;
      }

      const now = await this.dbNow(tx);
      await this.checkMessageRate(tx, me, now, limits.messages_per_hour);
      const messageId = await this.insertText(tx, id, me, text, body.client_msg_id, kind);

      const firstReply = isFirstReply(
        row.status,
        viewer.side,
        kind,
        row.first_reply_at ? new Date(row.first_reply_at) : null,
      );
      const marker = sql.raw(
        viewer.side === 'homeowner'
          ? 'homeowner_last_read_message_id'
          : 'professional_last_read_message_id',
      );
      // The professional's first text reply accepts the enquiry (ENQUIRY-005); J-19 recomputes
      // the professional's first-reply time after commit (D-P9-14).
      await tx.execute(sql`
        UPDATE conversations
           SET last_message_at = now(), ${marker} = ${messageId}
               ${firstReply ? sql`, status = 'active', first_reply_at = now()` : sql``}
         WHERE id = ${id}`);

      const recipientSide: ParticipantSide =
        viewer.side === 'homeowner' ? 'professional' : 'homeowner';
      const recipientUserId =
        recipientSide === 'homeowner' ? row.homeowner_user_id : row.pro_user_id;
      const senderName =
        viewer.side === 'homeowner' ? (row.ho_name ?? firstName(null)) : row.display_name;
      await this.notifyMessage(tx, id, recipientUserId, recipientSide, senderName, me);

      const startedAt = new Date(row.reopened_at ?? row.created_at);
      await this.events.write(tx, { userId: me, role: viewer.side }, 'message_sent', {
        conversation_id: id,
        sender_role: viewer.side,
        attachment_count: 0,
        is_first_reply: firstReply,
        seconds_since_enquiry: firstReply
          ? Math.max(0, Math.floor((now.getTime() - startedAt.getTime()) / 1000))
          : null,
      });
      return {
        message: toMessage(await loadMessage(tx, messageId), me),
        replayed: false,
        firstReplyOf: firstReply ? row.professional_id : null,
      };
    });
    if (result.firstReplyOf) await this.enqueueFirstReplyStats(result.firstReplyOf);
    return { message: result.message, replayed: result.replayed };
  }

  /**
   * After commit: J-19 for the professional (D-P9-14). A lost enqueue is logged, not an error:
   * the next first reply recomputes the same figures from the table.
   */
  private async enqueueFirstReplyStats(professionalId: string): Promise<void> {
    try {
      await this.maintenance.add(
        FIRST_REPLY_STATS_JOB,
        { professionalId },
        { jobId: firstReplyStatsJobId(professionalId), removeOnComplete: true, removeOnFail: 100 },
      );
    } catch (err) {
      this.logger.error(
        { professional_id: professionalId, err: err instanceof Error ? err.message : 'unknown' },
        'first-reply statistics enqueue failed',
      );
    }
  }

  // ---------------------------------------------------------------------------------------------
  // POST /conversations/{id}/decline (ENQUIRY-006)

  async decline(actor: UserActor, id: string, body: DeclineEnquiry): Promise<ConversationDetail> {
    const limits = await this.limits();
    return this.db.db.transaction(async (tx) => {
      const { row, viewer } = await this.participant(tx, actor, id, true);
      if (viewer.side !== 'professional') {
        throw new ApiError('ROLE_REQUIRED', { required_role: 'professional' });
      }
      // SAFETY-003: nothing crosses a block, a decline included (MSG-009 order: before the state).
      if (row.blocked) throw new ApiError('BLOCKED');
      if (row.status !== 'new') {
        throw new ApiError('DECLINE_NOT_ALLOWED', { current_status: row.status });
      }
      const note = body.note ?? null;
      await tx.execute(sql`
        UPDATE conversations
           SET status = 'declined', declined_at = now(), declined_reason_code = ${body.reason_code},
               declined_note = ${note}
         WHERE id = ${id}`);
      await this.systemLine(tx, id, { type: 'enquiry_declined', reason_code: body.reason_code });
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: actor.userId },
        action: 'conversation.declined',
        entityType: 'conversation',
        entityId: id,
        // The note stays in the thread only (11 line 279); audit keeps the code and presence.
        after: { reason_code: body.reason_code, has_note: note !== null },
      });
      await this.notifications.emit(tx, {
        userId: row.homeowner_user_id,
        copy: ntf18EnquiryDeclined(row.display_name, body.reason_code, id),
        entity: { type: 'conversation', id },
        dedupeKey: ntf18DedupeKey(id),
        actorUserId: actor.userId,
        push: { code: 'NTF-18', professionalLabel: row.display_name, reason: body.reason_code },
      });
      const now = await this.dbNow(tx);
      const startedAt = new Date(row.reopened_at ?? row.created_at);
      await this.events.write(
        tx,
        { userId: actor.userId, role: 'professional' },
        'enquiry_declined',
        {
          conversation_id: id,
          professional_id: row.professional_id,
          reason_code: body.reason_code,
          has_note: note !== null,
          hours_since_enquiry: Math.max(
            0,
            Math.floor((now.getTime() - startedAt.getTime()) / 3_600_000),
          ),
        },
      );
      const fresh = await loadConversation(tx, id, actor.userId);
      return toDetail(fresh!, viewer, this.storage, limits.reenquiry_after_days);
    });
  }
}
