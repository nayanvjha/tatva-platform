import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  CanvasComment,
  CanvasCommentCreate,
  CanvasElement,
  CanvasPeople,
  CanvasShare,
  CanvasShareCreate,
  CanvasShareCreated,
  CanvasShareList,
  CanvasThread,
  CanvasThreadCreate,
  CanvasThreadList,
  CanvasVersion,
  CanvasVersionCreate,
  CanvasVersionList,
  CanvasVersionRestored,
  ProjectRole,
  SharedCanvas,
} from '@tatva/contracts';
import { screenText } from '@tatva/core';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import { pgArray } from '../ai/sql-values';
import type { UserActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import type { Runner } from '../conversations/conversation-views';
import { NTF } from '../notifications/catalogue';
import { NotificationService } from '../notifications/notification.service';
import type { ProjectNeed } from '../projects/project-access';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import {
  CanvasDocumentsService,
  ELEMENT_COLUMNS,
  type DocRow,
  type ElRow,
} from './canvas-documents.service';

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');
const isoOrNull = (v: string | Date | null) => (v ? iso(v) : null);
const json = <T>(v: unknown): T => (typeof v === 'string' ? (JSON.parse(v) as T) : (v as T));
const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] || null;
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
/** Props a viewer never needs: where an import came from (ids of other records). */
const HIDDEN_PROPS = new Set(['source', 'board_item_id']);

interface ThreadRow {
  id: string;
  anchor_kind: 'element' | 'point';
  element_id: string | null;
  x: number;
  y: number;
  made_on_version: number;
  resolved_at: string | Date | null;
  created_at: string | Date;
  last_activity_at: string | Date;
  live: boolean | null;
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
}

/**
 * G-15 (09_CANVAS sections 9, 10, 13): named versions, comment threads and share links for Creative
 * Canvas documents. Roles come from `CanvasDocumentsService.access` (`projectAccess`): view reads,
 * comment comments, edit saves and restores versions, owner shares. A link is view-only or
 * comment-only; a signed-in member opening a comment link may comment, never edit.
 */
@Injectable()
export class CanvasCollabService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly docs: CanvasDocumentsService,
    private readonly features: FeatureFlagsService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationService,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private async on(flag: 'canvas_comments' | 'canvas_sharing'): Promise<void> {
    await this.docs.assertOn();
    if (!(await this.features.isOn(flag))) throw new ApiError('FEATURE_OFF');
  }

  private collab() {
    return this.settings.get(SETTING.canvasCollab.key, SETTING.canvasCollab.schema);
  }

  private async open(runner: Runner, me: string, id: string, need: ProjectNeed, lock = false) {
    return this.docs.access(runner, me, id, need, lock);
  }

  // ---------------------------------------------------------------------------------------------
  // Versions

  private version(r: {
    number: number;
    label: string | null;
    element_count: number;
    made_by_name: string | null;
    restored_from: number | null;
    created_at: string | Date;
  }): CanvasVersion {
    return {
      number: r.number,
      label: r.label,
      element_count: r.element_count,
      made_by_name: firstName(r.made_by_name),
      restored_from: r.restored_from,
      created_at: iso(r.created_at),
    };
  }

  private async saveSnapshot(
    tx: Tx,
    doc: DocRow,
    me: string,
    label: string | null,
    restoredFrom: number | null,
    docVersion: number,
  ) {
    const rows = (await tx.execute(sql`
      SELECT ${ELEMENT_COLUMNS} FROM canvas_elements WHERE document_id = ${doc.id} AND deleted_at IS NULL
       ORDER BY parent_id NULLS FIRST, z`)) as unknown as ElRow[];
    const elements = rows.map((r) => this.docs.element(r));
    const files = [...new Set(elements.map((e) => e.file_id).filter((f): f is string => !!f))];
    const [n] = (await tx.execute(sql`
      SELECT coalesce(max(number), 0) + 1 AS n FROM canvas_versions WHERE document_id = ${doc.id}`)) as unknown as {
      n: number;
    }[];
    const [v] = (await tx.execute(sql`
      INSERT INTO canvas_versions (document_id, number, label, snapshot, file_ids, element_count, doc_version, restored_from, made_by)
      VALUES (${doc.id}, ${Number(n!.n)}, ${label}, ${JSON.stringify(elements)}::jsonb,
              ${`{${files.join(',')}}`}::uuid[], ${elements.length}, ${docVersion}, ${restoredFrom}, ${me})
      RETURNING number, label, element_count, restored_from, created_at,
                (SELECT name FROM users WHERE id = ${me}) AS made_by_name`)) as unknown as Parameters<
      CanvasCollabService['version']
    >[0][];
    return this.version(v!);
  }

  async listVersions(actor: UserActor, id: string): Promise<CanvasVersionList> {
    await this.on('canvas_sharing');
    await this.open(this.db, actor.userId, id, 'view');
    const rows = (await this.db.execute(sql`
      SELECT v.number, v.label, v.element_count, v.restored_from, v.created_at, u.name AS made_by_name
        FROM canvas_versions v LEFT JOIN users u ON u.id = v.made_by
       WHERE v.document_id = ${id} ORDER BY v.number DESC LIMIT 100`)) as unknown as Parameters<
      CanvasCollabService['version']
    >[0][];
    return { data: rows.map((r) => this.version(r)) };
  }

  async saveVersion(
    actor: UserActor,
    id: string,
    body: CanvasVersionCreate,
  ): Promise<CanvasVersion> {
    await this.on('canvas_sharing');
    return this.db.transaction(async (tx) => {
      const { doc } = await this.open(tx, actor.userId, id, 'edit', true);
      return this.saveSnapshot(tx, doc, actor.userId, body.label ?? null, null, doc.version);
    });
  }

  /**
   * Restore never rewrites history: the live elements are removed and the snapshot's elements are
   * created again with new ids, as one new document version; then a new version row records it.
   * Threads pinned to removed elements keep their x, y (orphaned). Pictures whose file has gone show
   * the empty tile.
   */
  async restore(actor: UserActor, id: string, number: number): Promise<CanvasVersionRestored> {
    await this.on('canvas_sharing');
    const limits = await this.settings.get(SETTING.canvasLimits.key, SETTING.canvasLimits.schema);
    return this.db.transaction(async (tx) => {
      const { doc } = await this.open(tx, actor.userId, id, 'edit', true);
      const [v] = (await tx.execute(sql`
        SELECT snapshot FROM canvas_versions WHERE document_id = ${id} AND number = ${number}`)) as unknown as {
        snapshot: unknown;
      }[];
      if (!v) throw new ApiError('CANVAS_VERSION_NOT_FOUND');
      const snap = json<CanvasElement[]>(v.snapshot) ?? [];
      if (snap.length > limits.elements_per_document)
        throw new ApiError('CANVAS_LIMIT_REACHED', {
          limit: limits.elements_per_document,
          what: 'elements_per_document',
        });
      const next = doc.version + 1;
      await tx.execute(sql`
        UPDATE canvas_elements SET deleted_at = now(), version = version + 1,
               field_versions = field_versions || ${JSON.stringify({ '*': next })}::jsonb
         WHERE document_id = ${id} AND deleted_at IS NULL`);
      const ids = new Map(snap.map((e) => [e.id, randomUUID()]));
      const fv = JSON.stringify(
        Object.fromEntries(
          ['parent_id', 'z', 'x', 'y', 'w', 'h', 'rotation', 'props', 'locked', 'hidden'].map(
            (f) => [f, next],
          ),
        ),
      );
      // Parents first, so every parent row exists before its children. Scenario 2 W2.01 (AC-08): the
      // depths are worked out once, the files checked in one query and the rows written in batches, so
      // a large canvas restores in linear time.
      const depths = depthsOf(snap);
      const ordered = [...snap].sort((a, b) => depths.get(a.id)! - depths.get(b.id)!);
      const fileIds = [...new Set(snap.flatMap((e) => (e.file_id ? [e.file_id] : [])))];
      const present = new Set(
        fileIds.length
          ? (
              (await tx.execute(
                sql`SELECT id FROM files WHERE id = ANY(${pgArray(fileIds)}::uuid[])`,
              )) as unknown as { id: string }[]
            ).map((r) => r.id)
          : [],
      );
      for (let i = 0; i < ordered.length; i += RESTORE_BATCH) {
        const rows = ordered.slice(i, i + RESTORE_BATCH).map(
          (
            e,
          ) => sql`(${ids.get(e.id)!}, ${id}, ${e.parent_id ? (ids.get(e.parent_id) ?? null) : null}, ${e.type},
                      ${e.z}, ${e.x}, ${e.y}, ${e.w}, ${e.h}, ${e.rotation}, ${JSON.stringify(e.props)}::jsonb,
                      ${e.file_id && present.has(e.file_id) ? e.file_id : null}, ${e.locked},
                      ${e.hidden === true}, ${fv}::jsonb, ${actor.userId})`,
        );
        await tx.execute(sql`
          INSERT INTO canvas_elements (id, document_id, parent_id, type, z, x, y, w, h, rotation, props, file_id, locked, hidden, field_versions, created_by)
          VALUES ${sql.join(rows, sql`, `)}`);
      }
      await tx.execute(sql`UPDATE canvas_documents SET version = ${next} WHERE id = ${id}`);
      const saved = await this.saveSnapshot(tx, doc, actor.userId, null, number, next);
      const rows = (await tx.execute(sql`
        SELECT ${ELEMENT_COLUMNS} FROM canvas_elements WHERE document_id = ${id} AND deleted_at IS NULL`)) as unknown as ElRow[];
      return { version: next, saved, elements: rows.map((r) => this.docs.element(r)) };
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Comments

  /** The document's owner and its project's active members: the people a comment may mention. */
  private async people(
    runner: Runner,
    doc: DocRow,
  ): Promise<{ id: string; name: string | null }[]> {
    return (await runner.execute(sql`
      SELECT u.id, u.name FROM users u
       WHERE u.deleted_at IS NULL AND (u.id = ${doc.owner_user_id}
          OR (${doc.project_id}::uuid IS NOT NULL AND (
                u.id = (SELECT owner_user_id FROM home_projects WHERE id = ${doc.project_id})
             OR u.id IN (SELECT user_id FROM project_members WHERE project_id = ${doc.project_id} AND status = 'active'))))
       ORDER BY u.name`)) as unknown as { id: string; name: string | null }[];
  }

  async listPeople(actor: UserActor, id: string): Promise<CanvasPeople> {
    await this.on('canvas_comments');
    const { doc } = await this.open(this.db, actor.userId, id, 'comment');
    return {
      data: (await this.people(this.db, doc)).map((p) => ({
        user_id: p.id,
        name: firstName(p.name) ?? 'Member',
      })),
    };
  }

  private async threadsOf(
    runner: Runner,
    docId: string,
    me: string | null,
  ): Promise<CanvasThreadList> {
    const threads = (await runner.execute(sql`
      SELECT t.id, t.anchor_kind, t.element_id, t.x, t.y, t.made_on_version, t.resolved_at, t.created_at, t.last_activity_at,
             (SELECT e.deleted_at IS NULL FROM canvas_elements e WHERE e.id = t.element_id) AS live
        FROM canvas_threads t WHERE t.document_id = ${docId}
       ORDER BY t.resolved_at NULLS FIRST, t.last_activity_at DESC LIMIT 200`)) as unknown as ThreadRow[];
    const comments = threads.length
      ? ((await runner.execute(sql`
          SELECT c.id, c.thread_id, c.author_user_id, u.name AS author_name, c.body, c.mentions, c.created_at, c.edited_at
            FROM canvas_comments c LEFT JOIN users u ON u.id = c.author_user_id
           WHERE c.thread_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(threads.map((t) => t.id))}::jsonb)::uuid)
           ORDER BY c.created_at`)) as unknown as CommentRow[])
      : [];
    const mentioned = [...new Set(comments.flatMap((c) => c.mentions ?? []))];
    const names = new Map(
      mentioned.length
        ? (
            (await runner.execute(sql`
            SELECT id, name FROM users WHERE id IN (SELECT jsonb_array_elements_text(${JSON.stringify(mentioned)}::jsonb)::uuid)`)) as unknown as {
              id: string;
              name: string | null;
            }[]
          ).map((u) => [u.id, firstName(u.name) ?? 'Member'])
        : [],
    );
    const [read] = me
      ? ((await runner.execute(sql`
          SELECT read_at FROM canvas_comment_reads WHERE document_id = ${docId} AND user_id = ${me}`)) as unknown as {
          read_at: string | Date;
        }[])
      : [];
    const readAt = read ? new Date(read.read_at).getTime() : 0;
    const view = (c: CommentRow): CanvasComment => ({
      id: c.id,
      author_name: firstName(c.author_name),
      mine: !!me && c.author_user_id === me,
      body: c.body,
      mentions: (c.mentions ?? []).map((u) => ({ user_id: u, name: names.get(u) ?? 'Member' })),
      created_at: iso(c.created_at),
      edited_at: isoOrNull(c.edited_at),
    });
    const data: CanvasThread[] = threads.map((t) => {
      const cs = comments.filter((c) => c.thread_id === t.id);
      return {
        id: t.id,
        anchor_kind: t.anchor_kind,
        element_id: t.element_id,
        orphaned: t.anchor_kind === 'element' && t.live !== true,
        x: t.x,
        y: t.y,
        made_on_version: t.made_on_version,
        resolved_at: isoOrNull(t.resolved_at),
        created_at: iso(t.created_at),
        last_activity_at: iso(t.last_activity_at),
        unread:
          !!me &&
          cs.some((c) => c.author_user_id !== me && new Date(c.created_at).getTime() > readAt),
        comments: cs.map(view),
      };
    });
    return { data, unread_count: data.filter((t) => t.unread && !t.resolved_at).length };
  }

  async listThreads(actor: UserActor, id: string): Promise<CanvasThreadList> {
    await this.on('canvas_comments');
    await this.open(this.db, actor.userId, id, 'view');
    return this.threadsOf(this.db, id, actor.userId);
  }

  async markRead(actor: UserActor, id: string): Promise<void> {
    await this.on('canvas_comments');
    await this.open(this.db, actor.userId, id, 'view');
    await this.db.execute(sql`
      INSERT INTO canvas_comment_reads (document_id, user_id) VALUES (${id}, ${actor.userId})
      ON CONFLICT (document_id, user_id) DO UPDATE SET read_at = now()`);
  }

  private async checkBody(text: string): Promise<void> {
    const { comment_max_length } = await this.collab();
    if (text.length > comment_max_length)
      throw new ApiError('VALIDATION_FAILED', { issues: [{ path: '$.body', rule: 'max_length' }] });
    if (screenText(text) !== null) throw new ApiError('BLOCKED_TEXT');
  }

  /** Mentions are user ids of people on the canvas; anyone else is refused (never resolved by phone). */
  private async checkMentions(
    tx: Tx,
    doc: DocRow,
    mentions: string[] | undefined,
  ): Promise<string[]> {
    const unique = [...new Set(mentions ?? [])];
    if (!unique.length) return [];
    const allowed = new Set((await this.people(tx, doc)).map((p) => p.id));
    if (unique.some((m) => !allowed.has(m)))
      throw new ApiError('VALIDATION_FAILED', {
        issues: [{ path: '$.mentions', rule: 'not_on_canvas' }],
      });
    return unique;
  }

  /** The comment role: from the project, or from a comment link for a signed-in member. */
  private async commentDoc(tx: Tx, me: string, id: string, viaToken?: string): Promise<DocRow> {
    if (viaToken) {
      const share = await this.shareFor(tx, viaToken);
      if (share.document_id !== id || share.role !== 'commenter')
        throw new ApiError('CANVAS_COMMENT_NOT_ALLOWED');
      const [doc] = (await tx.execute(sql`
        SELECT id, project_id, owner_user_id, title, kind, source_board_id, version, updated_at, 0 AS element_count
          FROM canvas_documents WHERE id = ${id} AND deleted_at IS NULL`)) as unknown as DocRow[];
      if (!doc) throw new ApiError('NOT_FOUND');
      return doc;
    }
    try {
      return (await this.open(tx, me, id, 'comment')).doc;
    } catch {
      // A viewer may read but not comment; a stranger gets NOT_FOUND as for any read.
      await this.open(tx, me, id, 'view');
      throw new ApiError('CANVAS_COMMENT_NOT_ALLOWED');
    }
  }

  async createThread(
    actor: UserActor,
    id: string,
    body: CanvasThreadCreate,
    viaToken?: string,
  ): Promise<CanvasThread> {
    await this.on('canvas_comments');
    await this.checkBody(body.body);
    const me = actor.userId;
    const threadId = await this.db.transaction(async (tx) => {
      const doc = await this.commentDoc(tx, me, id, viaToken);
      const mentions = viaToken ? [] : await this.checkMentions(tx, doc, body.mentions);
      let x = 0;
      let y = 0;
      let elementId: string | null = null;
      if (body.anchor.kind === 'element') {
        const [e] = (await tx.execute(sql`
          SELECT id, x, y, w, h FROM canvas_elements WHERE id = ${body.anchor.element_id} AND document_id = ${id} AND deleted_at IS NULL`)) as unknown as {
          id: string;
          x: number;
          y: number;
          w: number;
        }[];
        if (!e) throw new ApiError('NOT_FOUND');
        elementId = e.id;
        x = e.x + e.w;
        y = e.y;
      } else {
        x = body.anchor.x;
        y = body.anchor.y;
      }
      const [t] = (await tx.execute(sql`
        INSERT INTO canvas_threads (document_id, made_on_version, anchor_kind, element_id, x, y, created_by)
        VALUES (${id}, ${doc.version}, ${body.anchor.kind}, ${elementId}, ${x}, ${y}, ${me}) RETURNING id`)) as unknown as {
        id: string;
      }[];
      const [c] = (await tx.execute(sql`
        INSERT INTO canvas_comments (thread_id, author_user_id, body, mentions)
        VALUES (${t!.id}, ${me}, ${body.body}, ${`{${mentions.join(',')}}`}::uuid[]) RETURNING id`)) as unknown as {
        id: string;
      }[];
      await this.notify(tx, { doc, threadId: t!.id, commentId: c!.id, me, mentions, reply: false });
      return t!.id;
    });
    return this.thread(id, threadId, me);
  }

  private async threadDoc(
    tx: Tx,
    threadId: string,
  ): Promise<{ document_id: string; resolved_at: string | null }> {
    const [t] = (await tx.execute(sql`
      SELECT document_id, resolved_at FROM canvas_threads WHERE id = ${threadId}`)) as unknown as {
      document_id: string;
      resolved_at: string | null;
    }[];
    if (!t) throw new ApiError('NOT_FOUND');
    return t;
  }

  private async thread(docId: string, threadId: string, me: string): Promise<CanvasThread> {
    const list = await this.threadsOf(this.db, docId, me);
    const t = list.data.find((x) => x.id === threadId);
    if (!t) throw new ApiError('NOT_FOUND');
    return t;
  }

  async reply(
    actor: UserActor,
    threadId: string,
    body: CanvasCommentCreate,
    viaToken?: string,
  ): Promise<CanvasThread> {
    await this.on('canvas_comments');
    await this.checkBody(body.body);
    const me = actor.userId;
    const docId = await this.db.transaction(async (tx) => {
      const t = await this.threadDoc(tx, threadId);
      const doc = await this.commentDoc(tx, me, t.document_id, viaToken);
      const mentions = viaToken ? [] : await this.checkMentions(tx, doc, body.mentions);
      const [c] = (await tx.execute(sql`
        INSERT INTO canvas_comments (thread_id, author_user_id, body, mentions)
        VALUES (${threadId}, ${me}, ${body.body}, ${`{${mentions.join(',')}}`}::uuid[]) RETURNING id`)) as unknown as {
        id: string;
      }[];
      await tx.execute(
        sql`UPDATE canvas_threads SET last_activity_at = now() WHERE id = ${threadId}`,
      );
      await this.notify(tx, { doc, threadId, commentId: c!.id, me, mentions, reply: true });
      return t.document_id;
    });
    return this.thread(docId, threadId, me);
  }

  private async commentRow(tx: Tx, commentId: string) {
    const [c] = (await tx.execute(sql`
      SELECT c.id, c.thread_id, c.author_user_id, t.document_id FROM canvas_comments c JOIN canvas_threads t ON t.id = c.thread_id
       WHERE c.id = ${commentId} AND c.deleted_at IS NULL`)) as unknown as {
      id: string;
      thread_id: string;
      author_user_id: string | null;
      document_id: string;
    }[];
    if (!c) throw new ApiError('NOT_FOUND');
    return c;
  }

  async editComment(actor: UserActor, commentId: string, text: string): Promise<CanvasThread> {
    await this.on('canvas_comments');
    await this.checkBody(text);
    const c = await this.db.transaction(async (tx) => {
      const row = await this.commentRow(tx, commentId);
      await this.open(tx, actor.userId, row.document_id, 'view');
      if (row.author_user_id !== actor.userId) throw new ApiError('NOT_FOUND');
      await tx.execute(
        sql`UPDATE canvas_comments SET body = ${text}, edited_at = now() WHERE id = ${commentId}`,
      );
      return row;
    });
    return this.thread(c.document_id, c.thread_id, actor.userId);
  }

  /** The author, or the canvas owner (audited), removes a comment; the row stays with no body. */
  async deleteComment(actor: UserActor, commentId: string): Promise<void> {
    await this.on('canvas_comments');
    await this.db.transaction(async (tx) => {
      const row = await this.commentRow(tx, commentId);
      const { role } = await this.open(tx, actor.userId, row.document_id, 'view');
      const own = row.author_user_id === actor.userId;
      if (!own && role !== 'owner') throw new ApiError('NOT_FOUND');
      await tx.execute(
        sql`UPDATE canvas_comments SET body = NULL, mentions = '{}', deleted_at = now() WHERE id = ${commentId}`,
      );
      if (!own) {
        await this.audit.write(tx, {
          actor: { actorType: 'user', actorId: actor.userId },
          action: 'canvas.comment_removed',
          entityType: 'canvas_document',
          entityId: row.document_id,
          after: { comment_id: commentId },
        });
      }
    });
  }

  async resolve(actor: UserActor, threadId: string, resolved: boolean): Promise<CanvasThread> {
    await this.on('canvas_comments');
    const docId = await this.db.transaction(async (tx) => {
      const t = await this.threadDoc(tx, threadId);
      await this.commentDoc(tx, actor.userId, t.document_id);
      await tx.execute(sql`
        UPDATE canvas_threads SET resolved_at = ${resolved ? sql`now()` : sql`NULL`},
               resolved_by = ${resolved ? actor.userId : null}, last_activity_at = now() WHERE id = ${threadId}`);
      return t.document_id;
    });
    return this.thread(docId, threadId, actor.userId);
  }

  /** One notice per recipient per comment: a mention, else a reply to earlier writers, else a new thread to the owner. */
  private async notify(
    tx: Tx,
    p: {
      doc: DocRow;
      threadId: string;
      commentId: string;
      me: string;
      mentions: string[];
      reply: boolean;
    },
  ): Promise<void> {
    const [author] = (await tx.execute(
      sql`SELECT name FROM users WHERE id = ${p.me}`,
    )) as unknown as { name: string | null }[];
    const name = firstName(author?.name) ?? 'Someone';
    const sent = new Set<string>([p.me]);
    const send = async (userId: string, kind: 'thread' | 'reply' | 'mention') => {
      if (sent.has(userId)) return;
      sent.add(userId);
      await this.notifications.emit(tx, {
        userId,
        copy: NTF.canvasComment(name, kind, p.doc.id, p.threadId),
        entity: { type: 'canvas_document', id: p.doc.id },
        dedupeKey: `canvascomment:${p.commentId}:${userId}`,
        actorUserId: p.me,
      });
    };
    for (const m of p.mentions) await send(m, 'mention');
    if (p.reply) {
      const writers = (await tx.execute(sql`
        SELECT DISTINCT author_user_id AS id FROM canvas_comments
         WHERE thread_id = ${p.threadId} AND author_user_id IS NOT NULL ORDER BY 1`)) as unknown as {
        id: string;
      }[];
      const people = new Set((await this.people(tx, p.doc)).map((x) => x.id));
      for (const w of writers) if (people.has(w.id)) await send(w.id, 'reply');
    } else {
      await send(p.doc.owner_user_id, 'thread');
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Share links

  private share(r: {
    id: string;
    role: 'viewer' | 'commenter';
    created_at: string | Date;
    expires_at: string | Date;
    revoked_at: string | Date | null;
    last_used_at: string | Date | null;
  }): CanvasShare {
    return {
      id: r.id,
      role: r.role,
      created_at: iso(r.created_at),
      expires_at: iso(r.expires_at),
      revoked: !!r.revoked_at,
      last_used_at: isoOrNull(r.last_used_at),
    };
  }

  async listShares(actor: UserActor, id: string): Promise<CanvasShareList> {
    await this.on('canvas_sharing');
    await this.open(this.db, actor.userId, id, 'owner');
    const rows = (await this.db.execute(sql`
      SELECT id, role, created_at, expires_at, revoked_at, last_used_at FROM canvas_shares
       WHERE document_id = ${id} ORDER BY created_at DESC LIMIT 50`)) as unknown as Parameters<
      CanvasCollabService['share']
    >[0][];
    return { data: rows.map((r) => this.share(r)) };
  }

  async createShare(
    actor: UserActor,
    id: string,
    body: CanvasShareCreate,
  ): Promise<CanvasShareCreated> {
    await this.on('canvas_sharing');
    const { share_default_expiry_days } = await this.collab();
    const days = body.expires_in_days ?? share_default_expiry_days;
    const token = randomBytes(32).toString('base64url');
    return this.db.transaction(async (tx) => {
      await this.open(tx, actor.userId, id, 'owner');
      const [r] = (await tx.execute(sql`
        INSERT INTO canvas_shares (document_id, token_hash, role, created_by, expires_at)
        VALUES (${id}, ${hashToken(token)}, ${body.role}, ${actor.userId}, now() + make_interval(days => ${days}))
        RETURNING id, role, created_at, expires_at, revoked_at, last_used_at`)) as unknown as Parameters<
        CanvasCollabService['share']
      >[0][];
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: actor.userId },
        action: 'canvas.share_created',
        entityType: 'canvas_document',
        entityId: id,
        after: { share_id: r!.id, role: body.role, days },
      });
      return { ...this.share(r!), token };
    });
  }

  async revokeShare(actor: UserActor, shareId: string): Promise<void> {
    await this.on('canvas_sharing');
    await this.db.transaction(async (tx) => {
      const [s] = (await tx.execute(
        sql`SELECT document_id FROM canvas_shares WHERE id = ${shareId}`,
      )) as unknown as { document_id: string }[];
      if (!s) throw new ApiError('NOT_FOUND');
      await this.open(tx, actor.userId, s.document_id, 'owner');
      await tx.execute(
        sql`UPDATE canvas_shares SET revoked_at = coalesce(revoked_at, now()) WHERE id = ${shareId}`,
      );
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: actor.userId },
        action: 'canvas.share_revoked',
        entityType: 'canvas_document',
        entityId: s.document_id,
        after: { share_id: shareId },
      });
    });
  }

  /** A live link, or CANVAS_SHARE_REVOKED: unknown, expired and revoked links get the same answer. */
  private async shareFor(
    runner: Runner,
    token: string,
  ): Promise<{ id: string; document_id: string; role: 'viewer' | 'commenter' }> {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw new ApiError('CANVAS_SHARE_REVOKED');
    const [s] = (await runner.execute(sql`
      SELECT s.id, s.document_id, s.role FROM canvas_shares s JOIN canvas_documents d ON d.id = s.document_id
       WHERE s.token_hash = ${hashToken(token)} AND s.revoked_at IS NULL AND s.expires_at > now() AND d.deleted_at IS NULL`)) as unknown as {
      id: string;
      document_id: string;
      role: 'viewer' | 'commenter';
    }[];
    if (!s) throw new ApiError('CANVAS_SHARE_REVOKED');
    return s;
  }

  async shared(token: string, me: string | null): Promise<SharedCanvas> {
    await this.on('canvas_sharing');
    const s = await this.shareFor(this.db, token);
    await this.db.execute(sql`UPDATE canvas_shares SET last_used_at = now() WHERE id = ${s.id}`);
    const [doc] = (await this.db.execute(
      sql`SELECT title, version FROM canvas_documents WHERE id = ${s.document_id}`,
    )) as unknown as { title: string; version: number }[];
    const elements = (await this.visibleElements(s.document_id)).map((r) => {
      const e = this.docs.element(r);
      return {
        ...e,
        props: Object.fromEntries(Object.entries(e.props).filter(([k]) => !HIDDEN_PROPS.has(k))),
      };
    });
    const comments = s.role === 'commenter' && (await this.features.isOn('canvas_comments'));
    return {
      title: doc!.title,
      role: s.role,
      version: doc!.version,
      elements,
      threads: comments ? (await this.threadsOf(this.db, s.document_id, me)).data : null,
    };
  }

  /**
   * W0.02 (FD-02, register 2): a shared file is served only when a visible element references it.
   * A hidden element, or one inside a hidden group or frame, answers the same 404 as an unknown
   * file, so a known file id reveals nothing and no signed link is issued for it.
   */
  async sharedFile(token: string, fileId: string, variant: 'display' | 'thumb'): Promise<string> {
    await this.on('canvas_sharing');
    const s = await this.shareFor(this.db, token);
    const visible = await this.visibleElements(s.document_id);
    if (!visible.some((r) => r.file_id === fileId)) throw new ApiError('NOT_FOUND');
    return this.docs.signedFile(s.document_id, fileId, variant);
  }

  /**
   * The live elements a share link shows: hidden layers, and what sits inside a hidden group or
   * frame, are left out. One walk used by the shared payload and the shared file route.
   */
  private async visibleElements(documentId: string): Promise<ElRow[]> {
    const rows = (await this.db.execute(sql`
      SELECT ${ELEMENT_COLUMNS} FROM canvas_elements WHERE document_id = ${documentId} AND deleted_at IS NULL`)) as unknown as ElRow[];
    const gone = new Set(rows.filter((r) => r.hidden).map((r) => r.id));
    for (let grew = gone.size > 0; grew;) {
      grew = false;
      for (const r of rows)
        if (!gone.has(r.id) && r.parent_id && gone.has(r.parent_id)) {
          gone.add(r.id);
          grew = true;
        }
    }
    return rows.filter((r) => !gone.has(r.id));
  }

  /** The document a comment link opens, for the shared comment routes. */
  async sharedDocument(token: string): Promise<{ id: string; role: ProjectRole }> {
    const s = await this.shareFor(this.db, token);
    return { id: s.document_id, role: s.role };
  }
}

/** Rows per INSERT when a version is restored. */
const RESTORE_BATCH = 200;

/** Each element's nesting depth, computed once with memoisation (a cycle stops at 50). */
function depthsOf(all: readonly CanvasElement[]): Map<string, number> {
  const byId = new Map(all.map((x) => [x.id, x]));
  const out = new Map<string, number>();
  const walk = (e: CanvasElement, guard: number): number => {
    const known = out.get(e.id);
    if (known !== undefined) return known;
    const parent = e.parent_id ? byId.get(e.parent_id) : undefined;
    const d = parent && guard < 50 ? walk(parent, guard + 1) + 1 : 0;
    out.set(e.id, d);
    return d;
  };
  for (const e of all) walk(e, 0);
  return out;
}
