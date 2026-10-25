import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  BlockCreated,
  BlockedUser,
  BlockedUserPage,
  BlocksQuery,
  CreateBlock,
} from '@tatva/contracts';
import { professionalPublicSql, type DbHandle } from '@tatva/db';
import type { Storage } from '@tatva/storage';
import { sql, type SQL } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { decodeCursor, encodeCursor, inputHash } from '../../common/pagination/cursor';
import { ENV, type Env } from '../../config/env';
import { DB, STORAGE } from '../../infra/infra.module';
import { isoSql } from '../discovery/cards';
import { publicImage, type PublicFile } from '../discovery/images';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

const DAY_MS = 86_400_000;
const PAGE = 20;

/** Something that runs drizzle SQL: the database or a transaction. */
type Runner = Pick<Tx, 'execute'>;

/** One person as a block names them: their professional profile when they have one. */
interface PersonRow {
  user_id: string;
  status: string;
  name: string | null;
  has_pro: boolean;
  display_name: string | null;
  cover: PublicFile | null;
}

/**
 * The columns that describe a blocked person (`u` aliases `users`). A professional is named by
 * the profile's display name with its cover; anyone else by the first word of their name; an
 * erased member is "Former member" (08 line 2023).
 */
const PERSON_COLUMNS = sql`
  u.id AS user_id, u.status, u.name,
  (pr.id IS NOT NULL) AS has_pro, pr.display_name,
  (SELECT json_build_object('id', cf.id, 'variants', cf.variants, 'variants_meta', cf.variants_meta)
     FROM files cf
    WHERE cf.id = pr.cover_file_id AND cf.scan_status = 'clean' AND cf.exif_stripped
      AND cf.moderation_status = 'approved' AND cf.deleted_at IS NULL) AS cover`;

const PERSON_JOINS = sql`
  FROM users u
  LEFT JOIN professionals pr ON pr.user_id = u.id AND pr.deleted_at IS NULL`;

/**
 * A member the caller may block (D-P10-27, SRS rule 3): someone they share a conversation with,
 * either side, or the owner of a public professional profile. `target` is a user id column.
 */
function visibleTo(me: string, target: SQL): SQL {
  return sql`(EXISTS (SELECT 1 FROM conversations vc
                        JOIN professionals vp ON vp.id = vc.professional_id
                       WHERE (vc.homeowner_user_id = ${me} AND vp.user_id = ${target})
                          OR (vc.homeowner_user_id = ${target} AND vp.user_id = ${me}))
           OR EXISTS (SELECT 1 FROM professionals pr2 JOIN users u2 ON u2.id = pr2.user_id
                       WHERE pr2.user_id = ${target}
                         AND ${sql.raw(professionalPublicSql('pr2', 'u2'))}))`;
}

/**
 * P10 blocks (08 §2.13; SAFETY-002, 004; P10-PLAN §5). A block is silent: nobody is told, and
 * only the blocker ever sees their own rows. Effects on other routes come from the both-ways
 * check (`blockedBetweenSql`, D-P10-04).
 */
@Injectable()
export class BlocksService {
  private readonly cursorKey: Buffer;

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(ENV) env: Env,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly events: ServerEventsService,
  ) {
    // As the conversations cursor (D-P9-42): deployed environments always set the key.
    this.cursorKey = env.DISCOVERY_CURSOR_KEY
      ? Buffer.from(env.DISCOVERY_CURSOR_KEY, 'base64')
      : randomBytes(32);
  }

  private async toBlockedUser(row: PersonRow, blockedAt: string): Promise<BlockedUser> {
    const gone = row.status === 'deleted';
    const name = row.has_pro ? row.display_name : (row.name?.trim().split(/\s+/)[0] ?? null);
    return {
      user_id: row.user_id,
      display_name: gone || !name ? 'Former member' : name,
      is_professional: row.has_pro,
      avatar:
        !gone && row.has_pro && row.cover
          ? await publicImage(this.storage, row.cover, 'thumb', name ?? '')
          : null,
      blocked_at: blockedAt,
    };
  }

  /** The user a block body names, or 404. A professional id names its owner. */
  private async targetUser(runner: Runner, body: CreateBlock): Promise<string> {
    const rows = (await runner.execute(
      body.professional_id
        ? sql`SELECT user_id FROM professionals WHERE id = ${body.professional_id} AND deleted_at IS NULL`
        : sql`SELECT id AS user_id FROM users WHERE id = ${body.user_id!}`,
    )) as unknown as { user_id: string }[];
    if (!rows[0]) throw new ApiError('NOT_FOUND');
    return rows[0].user_id;
  }

  /**
   * L-23: blocks placed in the last 24 hours, counted from the table (D-P10-05). A block that was
   * later removed no longer counts.
   */
  private async checkDailyLimit(runner: Runner, me: string, now: Date) {
    const { blocks_per_day: limit } = await this.settings.get(
      SETTING.safetyLimits.key,
      SETTING.safetyLimits.schema,
    );
    const [row] = (await runner.execute(sql`
      SELECT count(*)::int AS n, min(created_at) AS oldest FROM blocks
       WHERE blocker_user_id = ${me} AND created_at > now() - interval '24 hours'`)) as unknown as {
      n: number;
      oldest: string | null;
    }[];
    if (Number(row?.n ?? 0) < limit) return;
    const until = new Date(row!.oldest!).getTime() + DAY_MS;
    const retryAfterS = Math.max(1, Math.ceil((until - now.getTime()) / 1000));
    throw new ApiError('RATE_LIMITED', { retry_after_s: retryAfterS, limit }, undefined, {
      'Retry-After': String(retryAfterS),
    });
  }

  // ---------------------------------------------------------------------------------------------
  // POST /blocks

  /**
   * SAFETY-002. Checks in order: target known (404), self (422), visible to the caller (404 with
   * the same body), already blocked (409), daily limit (429). Self comes before visibility so a
   * self-block is always 422, whatever the caller's own profile shows (D-P10-07). The account
   * state (active or suspended, MVP-D-080) is the route's access rule.
   */
  async create(actor: UserActor, body: CreateBlock, now = new Date()): Promise<BlockCreated> {
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const target = await this.targetUser(tx, body);
      if (target === me) throw new ApiError('SELF_TARGET');
      const [visible] = (await tx.execute(
        sql`SELECT ${visibleTo(me, sql`${target}::uuid`)} AS ok`,
      )) as unknown as { ok: boolean }[];
      if (!visible?.ok) throw new ApiError('NOT_FOUND');
      const [existing] = (await tx.execute(sql`
        SELECT 1 FROM blocks WHERE blocker_user_id = ${me} AND blocked_user_id = ${target}`)) as unknown[];
      if (existing) throw new ApiError('BLOCK_EXISTS');
      await this.checkDailyLimit(tx, me, now);

      const inserted = (await tx.execute(sql`
        INSERT INTO blocks (blocker_user_id, blocked_user_id) VALUES (${me}, ${target})
        ON CONFLICT DO NOTHING
        RETURNING ${sql.raw(isoSql('created_at'))} AS created_at`)) as unknown as {
        created_at: string;
      }[];
      // A second identical request that raced this one.
      if (!inserted[0]) throw new ApiError('BLOCK_EXISTS');
      const createdAt = inserted[0].created_at;

      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'block.create',
        entityType: 'user',
        entityId: target,
      });
      await this.events.write(tx, { userId: me, role: actor.activeRole ?? null }, 'block_created', {
        source_screen_id: body.source_screen_id ?? null,
        blocker_role: actor.activeRole ?? null,
      });

      const [person] = (await tx.execute(
        sql`SELECT ${PERSON_COLUMNS} ${PERSON_JOINS} WHERE u.id = ${target}`,
      )) as unknown as PersonRow[];
      return {
        blocked_user_id: target,
        created_at: createdAt,
        blocked_user: await this.toBlockedUser(person!, createdAt),
      };
    });
  }

  // ---------------------------------------------------------------------------------------------
  // GET /blocks

  /** SAFETY-004: the caller's own blocks, newest first; never who blocked the caller. */
  async list(actor: UserActor, query: BlocksQuery): Promise<BlockedUserPage> {
    const me = actor.userId;
    const limit = query.limit ?? PAGE;
    const hash = inputHash({ route: 'blocks' });
    const after = query.cursor ? decodeCursor(this.cursorKey, query.cursor, hash) : null;
    const rows = (await this.db.db.execute(sql`
      SELECT ${PERSON_COLUMNS}, ${sql.raw(isoSql('b.created_at'))} AS blocked_at,
             to_char(b.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sort_at
        FROM blocks b
        JOIN users u ON u.id = b.blocked_user_id
        LEFT JOIN professionals pr ON pr.user_id = u.id AND pr.deleted_at IS NULL
       WHERE b.blocker_user_id = ${me}
         ${after ? sql`AND (b.created_at, b.blocked_user_id) < (${after.k[0] as string}::timestamptz, ${after.id}::uuid)` : sql``}
       ORDER BY b.created_at DESC, b.blocked_user_id DESC
       LIMIT ${limit + 1}`)) as unknown as (PersonRow & { blocked_at: string; sort_at: string })[];
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: await Promise.all(page.map((r) => this.toBlockedUser(r, r.blocked_at))),
      next_cursor:
        rows.length > limit && last
          ? encodeCursor(this.cursorKey, { k: [last.sort_at], id: last.user_id }, hash)
          : null,
    };
  }

  // ---------------------------------------------------------------------------------------------
  // DELETE /blocks/{userId}

  /**
   * SRS rule 8: removes only the caller's own row; a block the other person placed stays. 404
   * when the caller has no block on that member, with the unknown-id body.
   */
  async remove(actor: UserActor, userId: string): Promise<void> {
    const me = actor.userId;
    await this.db.db.transaction(async (tx) => {
      const deleted = (await tx.execute(sql`
        DELETE FROM blocks WHERE blocker_user_id = ${me} AND blocked_user_id = ${userId}
        RETURNING 1 AS ok`)) as unknown as unknown[];
      if (deleted.length === 0) throw new ApiError('NOT_FOUND');
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'block.remove',
        entityType: 'user',
        entityId: userId,
      });
      await this.events.write(
        tx,
        { userId: me, role: actor.activeRole ?? null },
        'block_removed',
        {},
      );
    });
  }
}
