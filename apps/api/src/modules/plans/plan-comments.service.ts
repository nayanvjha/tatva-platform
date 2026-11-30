import { Inject, Injectable } from '@nestjs/common';
import {
  type CreatePlanReply,
  type CreatePlanThread,
  type EditPlanComment,
  type PlanComment,
  type PlanCommentAnchor,
  type PlanScene,
  type PlanThread,
  type PlanThreadList,
  type PlanThreadsQuery,
  PLAN_COMMENT_EDIT_WINDOW_MS,
} from '@tatva/contracts';
import { screenText } from '@tatva/core';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import type { UserActor } from '../../common/access/current-user.decorator';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { NTF } from '../notifications/catalogue';
import { NotificationService } from '../notifications/notification.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { planAccess } from './plan-access';
import { readStoredPlan } from './plan-store';
import { PlansService } from './plans.service';

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');
const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] || null;

interface ThreadRow {
  id: string;
  made_on_version: number;
  anchor_kind: 'element' | 'point' | 'plan';
  element_kind: 'wall' | 'opening' | 'room' | 'furniture' | null;
  element_id: string | null;
  level_id: string | null;
  x_mm: number | null;
  y_mm: number | null;
  resolved_at: string | Date | null;
  last_activity_at: string | Date;
}

interface CommentRow {
  id: string;
  thread_id: string;
  author_user_id: string | null;
  author_name: string | null;
  body: string | null;
  mentions: string[];
  created_at: string | Date;
  edited_at: string | Date | null;
  deleted_at: string | Date | null;
  hidden_at: string | Date | null;
  blocked: boolean;
}

/**
 * Where an element is on the plan (its centre) and on which level, or null when the scene no longer
 * has it. A wall's centre is the midpoint of its nodes, an opening's is along its wall by its offset,
 * a room's is its anchor and a piece of furniture's is its footprint centre.
 */
export function elementCentre(
  scene: PlanScene,
  kind: 'wall' | 'opening' | 'room' | 'furniture',
  id: string,
): { x_mm: number; y_mm: number; level_id: string | null } | null {
  const node = (nid: string) => scene.nodes.find((n) => n.id === nid);
  const wallMid = (wid: string, along?: number) => {
    const w = scene.walls.find((x) => x.id === wid);
    const a = w && node(w.a);
    const b = w && node(w.b);
    if (!a || !b) return null;
    const len = Math.hypot(b.x_mm - a.x_mm, b.y_mm - a.y_mm) || 1;
    const t = along === undefined ? 0.5 : Math.min(1, Math.max(0, along / len));
    return {
      x_mm: Math.round(a.x_mm + (b.x_mm - a.x_mm) * t),
      y_mm: Math.round(a.y_mm + (b.y_mm - a.y_mm) * t),
      level_id: 'level_id' in a ? (a as { level_id: string }).level_id : null,
    };
  };
  if (kind === 'wall') return wallMid(id);
  if (kind === 'opening') {
    const o = scene.openings.find((x) => x.id === id);
    return o ? wallMid(o.wall_id, o.offset_mm) : null;
  }
  if (kind === 'room') {
    const r = scene.rooms.find((x) => x.id === id);
    return r ? { x_mm: r.anchor.x_mm, y_mm: r.anchor.y_mm, level_id: r.level_id } : null;
  }
  const f = scene.furniture.find((x) => x.id === id);
  return f ? { x_mm: f.x_mm, y_mm: f.y_mm, level_id: f.level_id } : null;
}

/**
 * BF-140 running DS-060: comments on a plan for the people on it (owner, editors, commenters;
 * `planAccess(need: 'comment')`). Viewers and link holders get 404. Comment text is written by
 * people only: it is screened for phone numbers and links (BLOCKED_TEXT, never echoed), and it is
 * never sent to the rule-based reader, the gateway or any model, never logged, and never put in an
 * audit entry, an event or a notification.
 */
@Injectable()
export class PlanCommentsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly plans: PlansService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationService,
    private readonly events: ServerEventsService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private screen(body: string): void {
    if (screenText(body) !== null) throw new ApiError('BLOCKED_TEXT');
  }

  /** The owner and active members, each with whether a block stands between them and `me`. */
  private async people(
    runner: Tx | DbHandle['db'],
    planId: string,
    me: string,
  ): Promise<{ id: string; name: string | null; blocked: boolean }[]> {
    return (await runner.execute(sql`
      SELECT u.id, u.name,
             (EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_user_id = ${me} AND b.blocked_user_id = u.id)
              OR EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_user_id = u.id AND b.blocked_user_id = ${me}))
               AS blocked
        FROM users u
       WHERE u.deleted_at IS NULL AND (
             u.id = (SELECT owner_user_id FROM home_plans WHERE id = ${planId})
          OR u.id IN (SELECT user_id FROM plan_members
                       WHERE plan_id = ${planId} AND status = 'active' AND user_id IS NOT NULL)
          -- W0.03: the plan's home project members are on the plan too.
          OR u.id IN (SELECT pm.user_id FROM project_members pm
                        JOIN home_plans hp2 ON hp2.project_id = pm.project_id AND hp2.id = ${planId}
                       WHERE pm.status = 'active' AND pm.user_id IS NOT NULL))
       ORDER BY u.id`)) as unknown as { id: string; name: string | null; blocked: boolean }[];
  }

  /** Mentions must be people on the plan with no block either way (422, generic message). */
  private async checkMentions(tx: Tx, planId: string, me: string, ids: string[]): Promise<void> {
    if (!ids.length) return;
    const people = new Map((await this.people(tx, planId, me)).map((p) => [p.id, p]));
    for (const id of ids) {
      const p = people.get(id);
      if (!p || p.blocked || id === me) throw new ApiError('PLAN_MENTION_NOT_ALLOWED');
    }
  }

  private async checkRate(tx: Tx, me: string, perHour: number): Promise<void> {
    const [n] = (await tx.execute(sql`
      SELECT count(*)::int AS n FROM plan_comments
       WHERE author_user_id = ${me} AND created_at > now() - interval '1 hour'`)) as unknown as {
      n: number;
    }[];
    if (Number(n?.n ?? 0) >= perHour)
      throw new ApiError('PLAN_COMMENT_LIMIT_REACHED', { limit: perHour });
  }

  async list(actor: UserActor, planId: string, query: PlanThreadsQuery): Promise<PlanThreadList> {
    await this.plans.assertOn();
    const me = actor.userId;
    const { plan } = await planAccess(this.db, me, planId, 'comment');
    const scene = readStoredPlan(plan.id, plan.scene);
    const threads = (await this.db.execute(sql`
      SELECT id, made_on_version, anchor_kind, element_kind, element_id, level_id, x_mm, y_mm,
             resolved_at, last_activity_at
        FROM plan_threads
       WHERE plan_id = ${planId}
         ${query.status === 'open' ? sql`AND resolved_at IS NULL` : sql``}
         ${query.status === 'resolved' ? sql`AND resolved_at IS NOT NULL` : sql``}
       ORDER BY last_activity_at DESC, id DESC
       LIMIT 200`)) as unknown as ThreadRow[];
    const ids = threads.map((t) => t.id);
    const comments = ids.length
      ? ((await this.db.execute(sql`
          SELECT c.id, c.thread_id, c.author_user_id, u.name AS author_name, c.body, c.mentions,
                 c.created_at, c.edited_at, c.deleted_at, c.hidden_at,
                 (c.author_user_id IS NOT NULL AND c.author_user_id <> ${me} AND (
                   EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_user_id = ${me} AND b.blocked_user_id = c.author_user_id)
                   OR EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_user_id = c.author_user_id AND b.blocked_user_id = ${me})))
                   AS blocked
            FROM plan_comments c LEFT JOIN users u ON u.id = c.author_user_id
           WHERE c.thread_id IN (${sql.join(
             ids.map((i) => sql`${i}::uuid`),
             sql`, `,
           )})
           ORDER BY c.created_at, c.id`)) as unknown as CommentRow[])
      : [];
    const [read] = (await this.db.execute(sql`
      SELECT last_read_at FROM plan_comment_reads WHERE plan_id = ${planId} AND user_id = ${me}`)) as unknown as {
      last_read_at: string | Date;
    }[];
    const readAt = read ? new Date(read.last_read_at).getTime() : 0;
    const people = await this.people(this.db, planId, me);
    const names = new Map(people.map((p) => [p.id, firstName(p.name)]));
    const now = Date.now();
    const items: PlanThread[] = [];
    let unreadCount = 0;
    for (const t of threads) {
      const mine = comments.filter((c) => c.thread_id === t.id && !c.blocked);
      if (!mine.length) continue;
      const unread = mine.some(
        (c) => c.author_user_id !== me && new Date(c.created_at).getTime() > readAt,
      );
      if (unread) unreadCount += 1;
      const anchor: PlanCommentAnchor =
        t.anchor_kind === 'element'
          ? {
              kind: 'element',
              element_kind: t.element_kind!,
              element_id: t.element_id!,
              ...(t.level_id ? { level_id: t.level_id } : {}),
            }
          : t.anchor_kind === 'point'
            ? {
                kind: 'point',
                x_mm: t.x_mm!,
                y_mm: t.y_mm!,
                ...(t.level_id ? { level_id: t.level_id } : {}),
              }
            : { kind: 'plan' };
      const gone =
        t.anchor_kind === 'element' && !elementCentre(scene, t.element_kind!, t.element_id!);
      items.push({
        id: t.id,
        anchor,
        x_mm: t.x_mm,
        y_mm: t.y_mm,
        made_on_version: t.made_on_version,
        orphaned_in_version: gone ? plan.current_version : null,
        resolved: t.resolved_at !== null,
        unread,
        last_activity_at: iso(t.last_activity_at),
        comments: mine.map((c) => this.toComment(c, me, names, now)),
      });
    }
    return {
      items,
      unread_count: unreadCount,
      people: people
        .filter((p) => !p.blocked)
        .map((p) => ({ id: p.id, first_name: firstName(p.name) })),
    };
  }

  private toComment(
    c: CommentRow,
    me: string,
    names: Map<string, string | null>,
    now: number,
  ): PlanComment {
    const own = c.author_user_id === me;
    const removed = c.deleted_at !== null || c.body === null;
    const hidden = !removed && c.hidden_at !== null && !own;
    return {
      id: c.id,
      author: { id: c.author_user_id, first_name: firstName(c.author_name), is_me: own },
      body: removed || hidden ? null : c.body,
      state: removed ? 'removed' : hidden ? 'hidden' : 'visible',
      mentions:
        removed || hidden
          ? []
          : c.mentions.map((id) => ({ id, first_name: names.get(id) ?? null })),
      created_at: iso(c.created_at),
      edited_at: c.edited_at ? iso(c.edited_at) : null,
      can_edit:
        own && !removed && now - new Date(c.created_at).getTime() < PLAN_COMMENT_EDIT_WINDOW_MS,
      can_delete: own && !removed,
      can_report: !own && !removed && !hidden && c.author_user_id !== null,
    };
  }

  async createThread(
    actor: UserActor,
    planId: string,
    body: CreatePlanThread,
  ): Promise<PlanThread> {
    await this.plans.assertOn();
    const me = actor.userId;
    this.screen(body.body);
    const limits = await this.settings.get(
      SETTING.planCommentLimits.key,
      SETTING.planCommentLimits.schema,
    );
    const threadId = await this.db.transaction(async (tx) => {
      const { plan } = await planAccess(tx, me, planId, 'comment', true);
      const scene = readStoredPlan(plan.id, plan.scene);
      await this.checkRate(tx, me, limits.comments_per_user_per_hour);
      const [count] = (await tx.execute(sql`
        SELECT count(*)::int AS n FROM plan_threads WHERE plan_id = ${planId}`)) as unknown as {
        n: number;
      }[];
      if (Number(count?.n ?? 0) >= limits.threads_per_plan)
        throw new ApiError('PLAN_COMMENT_LIMIT_REACHED', { limit: limits.threads_per_plan });
      await this.checkMentions(tx, planId, me, body.mentions);
      const a = body.anchor;
      let at: { x_mm: number | null; y_mm: number | null; level_id: string | null } = {
        x_mm: null,
        y_mm: null,
        level_id: null,
      };
      if (a.kind === 'element') {
        const c = elementCentre(scene, a.element_kind, a.element_id);
        if (!c) throw new ApiError('VALIDATION_FAILED', { field: 'anchor' });
        at = { ...c, level_id: a.level_id ?? c.level_id };
      } else if (a.kind === 'point') {
        if (a.level_id && !scene.levels.some((l) => l.id === a.level_id))
          throw new ApiError('VALIDATION_FAILED', { field: 'anchor' });
        at = { x_mm: a.x_mm, y_mm: a.y_mm, level_id: a.level_id ?? null };
      }
      const [t] = (await tx.execute(sql`
        INSERT INTO plan_threads (plan_id, made_on_version, anchor_kind, element_kind, element_id,
                                  level_id, x_mm, y_mm, created_by)
        VALUES (${planId}, ${plan.current_version}, ${a.kind},
                ${a.kind === 'element' ? a.element_kind : null},
                ${a.kind === 'element' ? a.element_id : null},
                ${at.level_id}, ${at.x_mm}, ${at.y_mm}, ${me})
        RETURNING id`)) as unknown as { id: string }[];
      const commentId = await this.insertComment(tx, t!.id, me, body.body, body.mentions);
      await this.notify(tx, {
        planId,
        ownerId: plan.owner_user_id,
        threadId: t!.id,
        commentId,
        me,
        mentions: body.mentions,
        reply: false,
      });
      await this.events.write(tx, { userId: me, role: actor.activeRole }, 'plan_comment_created', {
        plan_id: planId,
        anchor: a.kind,
        reply: false,
      });
      return t!.id;
    });
    return this.one(actor, planId, threadId);
  }

  async reply(
    actor: UserActor,
    planId: string,
    threadId: string,
    body: CreatePlanReply,
  ): Promise<PlanThread> {
    await this.plans.assertOn();
    const me = actor.userId;
    this.screen(body.body);
    const limits = await this.settings.get(
      SETTING.planCommentLimits.key,
      SETTING.planCommentLimits.schema,
    );
    await this.db.transaction(async (tx) => {
      const { plan } = await planAccess(tx, me, planId, 'comment');
      const [t] = (await tx.execute(sql`
        SELECT id, anchor_kind FROM plan_threads WHERE id = ${threadId} AND plan_id = ${planId}
         FOR UPDATE`)) as unknown as { id: string; anchor_kind: 'element' | 'point' | 'plan' }[];
      if (!t) throw new ApiError('NOT_FOUND');
      await this.checkRate(tx, me, limits.comments_per_user_per_hour);
      const [count] = (await tx.execute(sql`
        SELECT count(*)::int AS n FROM plan_comments WHERE thread_id = ${threadId}`)) as unknown as {
        n: number;
      }[];
      if (Number(count?.n ?? 0) >= limits.comments_per_thread)
        throw new ApiError('PLAN_COMMENT_LIMIT_REACHED', { limit: limits.comments_per_thread });
      await this.checkMentions(tx, planId, me, body.mentions);
      const commentId = await this.insertComment(tx, threadId, me, body.body, body.mentions);
      // A reply reopens a resolved thread (DS-060 section 12, proposal).
      await tx.execute(sql`
        UPDATE plan_threads SET last_activity_at = now(), resolved_at = NULL, resolved_by = NULL
         WHERE id = ${threadId}`);
      await this.notify(tx, {
        planId,
        ownerId: plan.owner_user_id,
        threadId,
        commentId,
        me,
        mentions: body.mentions,
        reply: true,
      });
      await this.events.write(tx, { userId: me, role: actor.activeRole }, 'plan_comment_created', {
        plan_id: planId,
        anchor: t.anchor_kind,
        reply: true,
      });
    });
    return this.one(actor, planId, threadId);
  }

  private async insertComment(
    tx: Tx,
    threadId: string,
    me: string,
    body: string,
    mentions: string[],
  ): Promise<string> {
    const unique = [...new Set(mentions)];
    const [c] = (await tx.execute(sql`
      INSERT INTO plan_comments (thread_id, author_user_id, body, mentions)
      VALUES (${threadId}, ${me}, ${body},
              ${
                unique.length
                  ? sql`ARRAY[${sql.join(
                      unique.map((m) => sql`${m}::uuid`),
                      sql`, `,
                    )}]`
                  : sql`'{}'::uuid[]`
              })
      RETURNING id`)) as unknown as { id: string }[];
    return c!.id;
  }

  /**
   * One notice per recipient per comment (`plancomment:{commentId}:{userId}`): a mention, else a reply
   * to someone who wrote in the thread, else a new thread to the owner. Never the comment text.
   */
  private async notify(
    tx: Tx,
    p: {
      planId: string;
      ownerId: string;
      threadId: string;
      commentId: string;
      me: string;
      mentions: string[];
      reply: boolean;
    },
  ): Promise<void> {
    const [author] = (await tx.execute(sql`
      SELECT name FROM users WHERE id = ${p.me}`)) as unknown as { name: string | null }[];
    const name = firstName(author?.name) ?? 'Someone';
    const sent = new Set<string>([p.me]);
    const send = async (userId: string, kind: 'thread' | 'reply' | 'mention') => {
      if (sent.has(userId)) return;
      sent.add(userId);
      await this.notifications.emit(tx, {
        userId,
        copy: NTF.planComment(name, kind, p.planId, p.threadId),
        entity: { type: 'home_plan', id: p.planId },
        dedupeKey: `plancomment:${p.commentId}:${userId}`,
        actorUserId: p.me,
      });
    };
    for (const m of p.mentions) await send(m, 'mention');
    if (p.reply) {
      const writers = (await tx.execute(sql`
        SELECT DISTINCT c.author_user_id AS id FROM plan_comments c
          JOIN plan_threads t ON t.id = c.thread_id
         WHERE c.thread_id = ${p.threadId} AND c.author_user_id IS NOT NULL
           AND (c.author_user_id = (SELECT owner_user_id FROM home_plans WHERE id = ${p.planId})
                OR c.author_user_id IN (SELECT user_id FROM plan_members WHERE plan_id = ${p.planId}
                                         AND status = 'active' AND role IN ('editor', 'commenter'))
                OR c.author_user_id IN (SELECT pm.user_id FROM project_members pm
                                          JOIN home_plans hp2 ON hp2.project_id = pm.project_id
                                         WHERE hp2.id = ${p.planId} AND pm.status = 'active'
                                           AND pm.role IN ('editor', 'commenter', 'professional')))
         ORDER BY 1`)) as unknown as { id: string }[];
      for (const w of writers) await send(w.id, 'reply');
    } else {
      await send(p.ownerId, 'thread');
    }
  }

  /** The author edits within the window (15 minutes, proposal); after that 409. */
  async edit(
    actor: UserActor,
    planId: string,
    commentId: string,
    body: EditPlanComment,
  ): Promise<PlanThread> {
    await this.plans.assertOn();
    const me = actor.userId;
    this.screen(body.body);
    const threadId = await this.db.transaction(async (tx) => {
      await planAccess(tx, me, planId, 'comment');
      const [c] = (await tx.execute(sql`
        SELECT c.id, c.thread_id, c.created_at, c.deleted_at FROM plan_comments c
          JOIN plan_threads t ON t.id = c.thread_id AND t.plan_id = ${planId}
         WHERE c.id = ${commentId} AND c.author_user_id = ${me}
         FOR UPDATE OF c`)) as unknown as {
        id: string;
        thread_id: string;
        created_at: string | Date;
        deleted_at: string | Date | null;
      }[];
      if (!c || c.deleted_at) throw new ApiError('NOT_FOUND');
      if (Date.now() - new Date(c.created_at).getTime() >= PLAN_COMMENT_EDIT_WINDOW_MS)
        throw new ApiError('PLAN_COMMENT_EDIT_CLOSED');
      await tx.execute(sql`
        UPDATE plan_comments SET body = ${body.body}, edited_at = now() WHERE id = ${commentId}`);
      return c.thread_id;
    });
    return this.one(actor, planId, threadId);
  }

  /** The author removes their comment at any time; the row stays as "Comment removed". */
  async remove(actor: UserActor, planId: string, commentId: string): Promise<void> {
    await this.plans.assertOn();
    const me = actor.userId;
    await this.db.transaction(async (tx) => {
      await planAccess(tx, me, planId, 'comment');
      const rows = (await tx.execute(sql`
        UPDATE plan_comments c SET body = NULL, mentions = '{}', deleted_at = now()
          FROM plan_threads t
         WHERE c.id = ${commentId} AND c.author_user_id = ${me} AND c.deleted_at IS NULL
           AND t.id = c.thread_id AND t.plan_id = ${planId}
        RETURNING c.id`)) as unknown as unknown[];
      if (!rows.length) throw new ApiError('NOT_FOUND');
    });
  }

  async resolve(
    actor: UserActor,
    planId: string,
    threadId: string,
    resolved: boolean,
  ): Promise<PlanThread> {
    await this.plans.assertOn();
    const me = actor.userId;
    await this.db.transaction(async (tx) => {
      await planAccess(tx, me, planId, 'comment');
      const rows = (await tx.execute(sql`
        UPDATE plan_threads
           SET resolved_at = ${resolved ? sql`now()` : null},
               resolved_by = ${resolved ? me : null}
         WHERE id = ${threadId} AND plan_id = ${planId}
        RETURNING id`)) as unknown as unknown[];
      if (!rows.length) throw new ApiError('NOT_FOUND');
    });
    return this.one(actor, planId, threadId);
  }

  async markRead(actor: UserActor, planId: string, at: string): Promise<void> {
    await this.plans.assertOn();
    const me = actor.userId;
    await planAccess(this.db, me, planId, 'comment');
    await this.db.execute(sql`
      INSERT INTO plan_comment_reads (plan_id, user_id, last_read_at)
      VALUES (${planId}, ${me}, LEAST(${at}::timestamptz, now()))
      ON CONFLICT (plan_id, user_id) DO UPDATE
        SET last_read_at = GREATEST(plan_comment_reads.last_read_at, EXCLUDED.last_read_at)`);
  }

  private async one(actor: UserActor, planId: string, threadId: string): Promise<PlanThread> {
    const list = await this.list(actor, planId, {});
    const t = list.items.find((x) => x.id === threadId);
    if (!t) throw new ApiError('NOT_FOUND');
    return t;
  }
}
