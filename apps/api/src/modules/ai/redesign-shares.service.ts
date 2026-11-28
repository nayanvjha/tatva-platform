import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  REDESIGN_LINKS_PER_PROJECT,
  REDESIGN_SHARE_EXPIRY_DAYS,
  REDESIGN_SHARED_URL_TTL_SECONDS,
  RedesignShareToken,
  redesignReceivedPath,
  redesignSharedPath,
  type CreateRedesignShare,
  type Message,
  type ReceivedRedesign,
  type RedesignCardPayload,
  type RedesignShareCreated,
  type RedesignSharing,
  type RedesignVersionKind,
  type SendRedesignVersion,
  type SharedRedesign,
} from '@tatva/contracts';
import { screenText } from '@tatva/core';
import type { DbHandle } from '@tatva/db';
import type { Storage } from '@tatva/storage';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { ENV, type Env } from '../../config/env';
import { DB, STORAGE } from '../../infra/infra.module';
import { ConversationsService } from '../conversations/conversations.service';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { assertAiOutputReleasable } from './output-review';

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');
const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] || null;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
type Runner = Pick<Tx, 'execute'>;

interface OwnedVersion {
  id: string;
  project_id: string;
  number: number;
  kind: RedesignVersionKind;
  made_with_ai: boolean;
  title: string;
  /** ARD 13: the version image's purpose and moderation state (share refusal). */
  file_purpose: string;
  file_moderation: string;
}

interface ImageRow {
  title: string;
  number: number;
  kind: RedesignVersionKind;
  made_with_ai: boolean;
  created_at: string | Date;
  approved: boolean;
  after_key: string | null;
  after_mime: string | null;
  after_display: string | null;
  before_key: string | null;
  before_mime: string | null;
  before_display: string | null;
}

/** A shared image's file: present, scanned clean, EXIF removed, not taken down by staff. */
const FILE_OK = (alias: string) =>
  sql.raw(`${alias}.deleted_at IS NULL AND ${alias}.scan_status = 'clean' AND ${alias}.exif_stripped
           AND ${alias}.moderation_status NOT IN ('flagged', 'removed')`);

/** ARD 13 (D-ARD-20): an AI image is shown to anyone else only once moderation approved it. */
const AFTER_OK = (alias: string) =>
  sql.raw(`${alias}.deleted_at IS NULL AND ${alias}.scan_status = 'clean' AND ${alias}.exif_stripped
           AND ${alias}.moderation_status NOT IN ('flagged', 'removed')
           AND (${alias}.purpose <> 'ai_output' OR ${alias}.moderation_status = 'approved')`);

/** The columns a shared view reads: the version, its image and its "before" photo. */
const IMAGE_COLUMNS = sql`
  p.title, v.number, v.kind, v.made_with_ai, v.created_at,
  (p.approved_redesign_version_id = v.id) AS approved,
  fa.storage_key AS after_key, fa.mime AS after_mime, fa.variants->>'display' AS after_display,
  fb.storage_key AS before_key, fb.mime AS before_mime, fb.variants->>'display' AS before_display`;

/**
 * EC-018 (TATVA-DOCS/36 Prompt 018; D-EC-15, D-EC-1801 to D-EC-1806): sharing one room redesign
 * version, and its named approval. Behind `ai_redesign` and `sharing` (404 while either is off).
 *
 * Links: 32 random bytes as base64url, shown once; only the sha256 hex is kept. A link always ends
 * (7 or 30 days, D-EC-1802) and the owner can stop it at once. Every failed open (no such link,
 * ended, stopped, project deleted, image gone, switch off) is the same 404, so a link cannot tell
 * anyone that a private design exists (spec 7.6, 12.11 rule 2). A link holder sees the one version,
 * its "before" photo and "Made with Tatva AI"; never the owner's name, phone number or note.
 *
 * Send to a professional (D-EC-1804): a `redesign_shares` row of kind `conversation` names the one
 * version, so the professional sees only that version (spec 12.10 rule 4); the message is the plain
 * line with the web link. Approval (D-EC-1806): the owner, by name, through a signed-in session; no
 * AI capability or worker job writes these columns (spec 12.11 rule 3). Nothing here writes a token,
 * a phone number or a design title to a log, an event or an audit entry.
 */
@Injectable()
export class RedesignSharesService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(ENV) private readonly env: Env,
    @Inject(STORAGE) private readonly storage: Storage,
    private readonly features: FeatureFlagsService,
    private readonly conversations: ConversationsService,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private async assertOn(): Promise<void> {
    await this.features.assertOn('ai_redesign');
    await this.features.assertOn('sharing');
  }

  /** The caller's version in a project they own that is not deleted; anything else is 404. */
  private async ownVersion(
    tx: Runner,
    userId: string,
    versionId: string,
    lock = false,
  ): Promise<OwnedVersion> {
    const rows = (await tx.execute(sql`
      SELECT v.id, v.project_id, v.number, v.kind, v.made_with_ai, p.title,
             f.purpose::text AS file_purpose, f.moderation_status::text AS file_moderation
        FROM redesign_versions v
        JOIN design_projects p ON p.id = v.project_id AND p.deleted_at IS NULL
        JOIN files f ON f.id = v.file_id AND f.deleted_at IS NULL
       WHERE v.id = ${versionId} AND p.owner_user_id = ${userId}
       ${lock ? sql`FOR UPDATE OF p` : sql``}`)) as unknown as OwnedVersion[];
    const row = rows[0];
    if (!row) throw new ApiError('NOT_FOUND');
    return { ...row, number: Number(row.number) };
  }

  private async ownProject(tx: Runner, userId: string, projectId: string): Promise<void> {
    const rows = (await tx.execute(sql`
      SELECT id FROM design_projects
       WHERE id = ${projectId} AND owner_user_id = ${userId} AND deleted_at IS NULL`)) as unknown as {
      id: string;
    }[];
    if (!rows[0]) throw new ApiError('NOT_FOUND');
  }

  // ---- the owner's view ---------------------------------------------------------------------

  async sharing(actor: UserActor, projectId: string): Promise<RedesignSharing> {
    await this.assertOn();
    await this.ownProject(this.db, actor.userId, projectId);
    return this.view(this.db, actor.userId, projectId);
  }

  private async view(tx: Runner, me: string, projectId: string): Promise<RedesignSharing> {
    const [approval] = (await tx.execute(sql`
      SELECT p.approved_redesign_version_id AS version_id, v.number, p.approved_at,
             p.approved_by_user_id, u.name
        FROM design_projects p
        JOIN redesign_versions v ON v.id = p.approved_redesign_version_id
        LEFT JOIN users u ON u.id = p.approved_by_user_id AND u.status <> 'deleted'
       WHERE p.id = ${projectId}`)) as unknown as {
      version_id: string;
      number: number;
      approved_at: string | Date;
      approved_by_user_id: string | null;
      name: string | null;
    }[];
    const links = (await tx.execute(sql`
      SELECT s.id, s.version_id, v.number, s.created_at, s.expires_at
        FROM redesign_shares s JOIN redesign_versions v ON v.id = s.version_id
       WHERE s.project_id = ${projectId} AND s.kind = 'link' AND s.revoked_at IS NULL
         AND s.expires_at > now()
       ORDER BY s.created_at DESC`)) as unknown as {
      id: string;
      version_id: string;
      number: number;
      created_at: string | Date;
      expires_at: string | Date;
    }[];
    const sent = (await tx.execute(sql`
      SELECT s.id, s.version_id, v.number, s.conversation_id, s.created_at,
             CASE WHEN pr.deleted_at IS NULL THEN pr.display_name END AS professional_name
        FROM redesign_shares s
        JOIN redesign_versions v ON v.id = s.version_id
        JOIN conversations c ON c.id = s.conversation_id
        JOIN professionals pr ON pr.id = c.professional_id
       WHERE s.project_id = ${projectId} AND s.kind = 'conversation' AND s.revoked_at IS NULL
       ORDER BY s.created_at DESC`)) as unknown as {
      id: string;
      version_id: string;
      number: number;
      conversation_id: string;
      created_at: string | Date;
      professional_name: string | null;
    }[];
    return {
      project_id: projectId,
      approval: approval
        ? {
            version_id: approval.version_id,
            version_number: Number(approval.number),
            approved_by_first_name: firstName(approval.name),
            approved_by_me: approval.approved_by_user_id === me,
            approved_at: iso(approval.approved_at),
          }
        : null,
      links: links.map((l) => ({
        id: l.id,
        version_id: l.version_id,
        version_number: Number(l.number),
        created_at: iso(l.created_at),
        expires_at: iso(l.expires_at),
      })),
      conversations: sent.map((c) => ({
        id: c.id,
        version_id: c.version_id,
        version_number: Number(c.number),
        conversation_id: c.conversation_id,
        professional_name: c.professional_name,
        created_at: iso(c.created_at),
      })),
      limits: { links_per_project: REDESIGN_LINKS_PER_PROJECT },
    };
  }

  /** A new view-only link to one version. The token is in this answer once. */
  async createLink(
    actor: UserActor,
    versionId: string,
    body: CreateRedesignShare,
  ): Promise<RedesignShareCreated> {
    await this.assertOn();
    const me = actor.userId;
    const days = REDESIGN_SHARE_EXPIRY_DAYS[body.expiry ?? '30_days'];
    return this.db.transaction(async (tx) => {
      const version = await this.ownVersion(tx, me, versionId, true);
      assertAiOutputReleasable(version.file_purpose, version.file_moderation);
      const [count] = (await tx.execute(sql`
        SELECT count(*)::int AS n FROM redesign_shares
         WHERE project_id = ${version.project_id} AND kind = 'link' AND revoked_at IS NULL
           AND expires_at > now()`)) as unknown as { n: number }[];
      if (count!.n >= REDESIGN_LINKS_PER_PROJECT)
        throw new ApiError('REDESIGN_SHARE_LIMIT_REACHED', { limit: REDESIGN_LINKS_PER_PROJECT });
      const token = randomBytes(32).toString('base64url');
      const [row] = (await tx.execute(sql`
        INSERT INTO redesign_shares (project_id, version_id, kind, token_hash, expires_at, created_by)
        VALUES (${version.project_id}, ${version.id}, 'link', ${hashToken(token)},
                now() + make_interval(days => ${days}), ${me})
        RETURNING id, expires_at`)) as unknown as { id: string; expires_at: string | Date }[];
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'redesign_share.link_create',
        entityType: 'design_project',
        entityId: version.project_id,
        after: { share_id: row!.id, version_id: version.id, days },
      });
      return {
        id: row!.id,
        version_id: version.id,
        token,
        path: redesignSharedPath(token),
        expires_at: iso(row!.expires_at),
      };
    });
  }

  /** Stops a link or a conversation share at once. Idempotent; another person's share is 404. */
  async revoke(actor: UserActor, versionId: string, shareId: string): Promise<void> {
    await this.assertOn();
    const me = actor.userId;
    await this.db.transaction(async (tx) => {
      const version = await this.ownVersion(tx, me, versionId);
      const rows = (await tx.execute(sql`
        SELECT id, kind, revoked_at FROM redesign_shares
         WHERE id = ${shareId} AND version_id = ${version.id}`)) as unknown as {
        id: string;
        kind: string;
        revoked_at: string | Date | null;
      }[];
      const share = rows[0];
      if (!share) throw new ApiError('NOT_FOUND');
      if (share.revoked_at) return;
      await tx.execute(sql`UPDATE redesign_shares SET revoked_at = now() WHERE id = ${share.id}`);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'redesign_share.revoke',
        entityType: 'design_project',
        entityId: version.project_id,
        after: { share_id: share.id, kind: share.kind },
      });
    });
  }

  // ---- approval -------------------------------------------------------------------------------

  /** The owner approves this version by name (D-EC-1806). Approving another moves the approval. */
  async approve(actor: UserActor, versionId: string): Promise<RedesignSharing> {
    await this.assertOn();
    const me = actor.userId;
    return this.db.transaction(async (tx) => {
      const version = await this.ownVersion(tx, me, versionId, true);
      assertAiOutputReleasable(version.file_purpose, version.file_moderation);
      await tx.execute(sql`
        UPDATE design_projects
           SET approved_redesign_version_id = ${version.id}, approved_by_user_id = ${me},
               approved_at = now(), updated_at = now()
         WHERE id = ${version.project_id}`);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'redesign_version.approve',
        entityType: 'design_project',
        entityId: version.project_id,
        after: { version_id: version.id, version_number: version.number },
      });
      return this.view(tx, me, version.project_id);
    });
  }

  async withdraw(actor: UserActor, projectId: string): Promise<RedesignSharing> {
    await this.assertOn();
    const me = actor.userId;
    return this.db.transaction(async (tx) => {
      await this.ownProject(tx, me, projectId);
      const [before] = (await tx.execute(sql`
        SELECT approved_redesign_version_id AS version_id FROM design_projects
         WHERE id = ${projectId} FOR UPDATE`)) as unknown as { version_id: string | null }[];
      if (before?.version_id) {
        await tx.execute(sql`
          UPDATE design_projects
             SET approved_redesign_version_id = NULL, approved_by_user_id = NULL, approved_at = NULL,
                 updated_at = now()
           WHERE id = ${projectId}`);
        await this.audit.write(tx, {
          actor: { actorType: 'user', actorId: me },
          action: 'redesign_version.approval_withdraw',
          entityType: 'design_project',
          entityId: projectId,
          before: { version_id: before.version_id },
        });
      }
      return this.view(tx, me, projectId);
    });
  }

  // ---- send to a professional -----------------------------------------------------------------

  async send(
    actor: UserActor,
    versionId: string,
    body: SendRedesignVersion,
    key: string | undefined,
  ): Promise<{ status: number; body: Message; replayed: boolean }> {
    await this.assertOn();
    const me = actor.userId;
    if (body.note && screenText(body.note) !== null) throw new ApiError('BLOCKED_TEXT');
    // Owner first: anyone else is 404 before the conversation is looked at.
    const owned = await this.ownVersion(this.db, me, versionId);
    assertAiOutputReleasable(owned.file_purpose, owned.file_moderation);
    try {
      return await this.conversations.shareRedesign(
        actor,
        body.conversation_id,
        versionId,
        async (tx, info) => {
          const version = await this.ownVersion(tx, me, versionId, true);
          assertAiOutputReleasable(version.file_purpose, version.file_moderation);
          const live = (await tx.execute(sql`
            SELECT id FROM redesign_shares
             WHERE version_id = ${version.id} AND kind = 'conversation'
               AND conversation_id = ${info.conversationId} AND revoked_at IS NULL
             LIMIT 1`)) as unknown as { id: string }[];
          let shareId = live[0]?.id;
          if (!shareId) {
            const [row] = (await tx.execute(sql`
              INSERT INTO redesign_shares (project_id, version_id, kind, conversation_id, created_by)
              VALUES (${version.project_id}, ${version.id}, 'conversation', ${info.conversationId}, ${me})
              RETURNING id`)) as unknown as { id: string }[];
            shareId = row!.id;
          }
          const card: RedesignCardPayload = {
            type: 'redesign',
            project_id: version.project_id,
            share_id: shareId,
            version_id: version.id,
            version_number: version.number,
            title: version.title.slice(0, 200),
            made_with_ai: version.made_with_ai,
          };
          const link = `${this.env.PUBLIC_WEB_URL ?? ''}${redesignReceivedPath(info.conversationId, shareId)}`;
          const fallback = `${info.senderFirstName} sent a room design: ${version.title}, version ${version.number}. Open it on the web: ${link}`;
          await this.audit.write(tx, {
            actor: { actorType: 'user', actorId: me },
            action: 'redesign_share.conversation_send',
            entityType: 'design_project',
            entityId: version.project_id,
            after: {
              share_id: shareId,
              version_id: version.id,
              conversation_id: info.conversationId,
            },
          });
          return { card, fallback: fallback.slice(0, 4000) };
        },
        body.note,
        key,
      );
    } catch (err) {
      // The conversation's refusal in the redesign's own words (closed, blocked, not a participant).
      if (err instanceof ApiError && err.code === 'BOARD_SHARE_TARGET_INVALID')
        throw new ApiError('REDESIGN_SEND_TARGET_INVALID', err.details);
      throw err;
    }
  }

  // ---- what the other person sees ---------------------------------------------------------------

  /** Anyone with the link: the one version, while the link is live. Every failure is the same 404. */
  async shared(token: string): Promise<SharedRedesign> {
    if (!RedesignShareToken.safeParse(token).success) throw new ApiError('NOT_FOUND');
    await this.assertOn();
    const rows = (await this.db.execute(sql`
      SELECT ${IMAGE_COLUMNS}
        FROM redesign_shares s
        JOIN design_projects p ON p.id = s.project_id AND p.deleted_at IS NULL
        JOIN redesign_versions v ON v.id = s.version_id
        JOIN files fa ON fa.id = v.file_id AND ${AFTER_OK('fa')}
        LEFT JOIN files fb ON fb.id = v.original_file_id AND ${FILE_OK('fb')}
       WHERE s.token_hash = ${hashToken(token)} AND s.kind = 'link' AND s.revoked_at IS NULL
         AND s.expires_at > now()
       LIMIT 1`)) as unknown as ImageRow[];
    const row = rows[0];
    if (!row) throw new ApiError('NOT_FOUND');
    return this.toShared(row);
  }

  /**
   * The professional (or the homeowner) through the conversation: a participant, a live
   * conversation share, a project not deleted. The one version that was sent. Anything else is 404.
   */
  async received(
    actor: UserActor,
    conversationId: string,
    shareId: string,
  ): Promise<ReceivedRedesign> {
    await this.assertOn();
    const me = actor.userId;
    const rows = (await this.db.execute(sql`
      SELECT ${IMAGE_COLUMNS}, ou.name AS owner_name, s.created_at AS sent_at
        FROM redesign_shares s
        JOIN conversations c ON c.id = s.conversation_id
        JOIN professionals pr ON pr.id = c.professional_id
        JOIN design_projects p ON p.id = s.project_id AND p.deleted_at IS NULL
        JOIN users ou ON ou.id = p.owner_user_id
        JOIN redesign_versions v ON v.id = s.version_id
        JOIN files fa ON fa.id = v.file_id AND ${AFTER_OK('fa')}
        LEFT JOIN files fb ON fb.id = v.original_file_id AND ${FILE_OK('fb')}
       WHERE s.id = ${shareId} AND s.conversation_id = ${conversationId}
         AND s.kind = 'conversation' AND s.revoked_at IS NULL
         AND (c.homeowner_user_id = ${me} OR pr.user_id = ${me})
       LIMIT 1`)) as unknown as (ImageRow & {
      owner_name: string | null;
      sent_at: string | Date;
    })[];
    const row = rows[0];
    if (!row) throw new ApiError('NOT_FOUND');
    return {
      ...(await this.toShared(row)),
      homeowner_first_name: firstName(row.owner_name),
      sent_at: iso(row.sent_at),
    };
  }

  private async signed(key: string | null, display: string | null, mime: string | null) {
    if (!key && !display) return null;
    const useDisplay = display !== null;
    return this.storage.signedRead(
      useDisplay ? display : key!,
      useDisplay ? 'image/jpeg' : (mime ?? 'image/jpeg'),
      REDESIGN_SHARED_URL_TTL_SECONDS,
    );
  }

  private async toShared(row: ImageRow): Promise<SharedRedesign> {
    const after = await this.signed(row.after_key, row.after_display, row.after_mime);
    if (!after) throw new ApiError('NOT_FOUND');
    const before =
      row.kind === 'original'
        ? null
        : await this.signed(row.before_key, row.before_display, row.before_mime);
    return {
      project_title: row.title,
      version_number: Number(row.number),
      kind: row.kind,
      made_with_ai: row.made_with_ai,
      image_url: after.url,
      before_url: before?.url ?? null,
      urls_expire_at: iso(after.expiresAt),
      created_at: iso(row.created_at),
      approved: row.approved === true,
    };
  }
}
