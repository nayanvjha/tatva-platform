import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  AdminPersonRecord,
  AdminRevealRequest,
  AdminRevealResult,
  AdminUserList,
  AdminUserListItem,
  AdminUserSearch,
  AdminUserSearchResult,
  AdminUsersQuery,
} from '@tatva/contracts';
import { looksLikePhone, maskIndianPhone, normalisePhone } from '@tatva/core';
import { type DbHandle, LIBRARY_HOLDER_USER_ID, professionalPublicSql } from '@tatva/db';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { decodeCursor, encodeCursor, inputHash } from '../../common/pagination/cursor';
import { ENV, type Env } from '../../config/env';
import { DB } from '../../infra/infra.module';

const LIST_LIMIT = 20;
const SEARCH_LIMIT = 20;

interface PersonRow {
  id: string;
  name: string | null;
  phone: string | null;
  roles: string[] | null;
  status: AdminUserListItem['status'];
  suspended_at: Date | null;
  verification_status: AdminUserListItem['verification_status'];
  created_at: Date;
  last_seen_at: Date | null;
}

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

/** `r•••@example.com`: the first character and the domain only (ADM-25 account tab). */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '•••';
  return `${email[0]}•••${email.slice(at)}`;
}

function item(row: PersonRow, withPhone: boolean): AdminUserListItem {
  return {
    id: row.id,
    name: row.name,
    roles: (row.roles ?? []) as AdminUserListItem['roles'],
    status: row.status,
    suspended_at: iso(row.suspended_at),
    verification_status: row.verification_status,
    created_at: iso(row.created_at)!,
    last_seen_at: iso(row.last_seen_at),
    ...(withPhone && row.phone ? { phone_masked: maskIndianPhone(row.phone) } : {}),
  };
}

/** `%` and `_` typed by staff are literal characters, not patterns. */
const likeLiteral = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * ADM-04 People and ADM-25 Person record (08 §4.5.1 to §4.5.4, ADMIN-007, ADMIN-010). Names and
 * phones never arrive in a query string (10 C-5): browsing takes filters only, search is a POST
 * body. A phone search, a record open and a reveal are audited with the access reason before
 * anything is returned; the phone itself is never written to the audit row or a log.
 * `pending_consent` rows are not accounts (MVP-D-050) and never appear.
 */
@Injectable()
export class PeopleService {
  private readonly cursorKey: Buffer;

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(ENV) env: Env,
    private readonly audit: AuditService,
  ) {
    // As the other list cursors (D-P9-42): deployed environments always set the key.
    this.cursorKey = env.DISCOVERY_CURSOR_KEY
      ? Buffer.from(env.DISCOVERY_CURSOR_KEY, 'base64')
      : randomBytes(32);
  }

  /** 08 §4.5.1: newest first, filters only. */
  async list(query: AdminUsersQuery): Promise<AdminUserList> {
    const limit = query.limit ?? LIST_LIMIT;
    const filters = {
      status: query.status ?? null,
      role: query.role ?? null,
      verification_status: query.verification_status ?? null,
    };
    const hash = inputHash({ route: 'admin.users', ...filters });
    const after = query.cursor ? decodeCursor(this.cursorKey, query.cursor, hash) : null;
    const afterAt = after ? String(after.k[0]) : null;
    const rows = await this.db.sql<PersonRow[]>`
      SELECT u.id, u.name, NULL::text AS phone,
             (SELECT array_agg(r.role::text ORDER BY r.role) FROM user_roles r WHERE r.user_id = u.id) AS roles,
             u.status, u.suspended_at, p.verification_status, u.created_at, u.last_seen_at
        FROM users u
        LEFT JOIN professionals p ON p.user_id = u.id
       WHERE u.status <> 'pending_consent' AND u.id <> ${LIBRARY_HOLDER_USER_ID}::uuid
         AND (${filters.status}::user_status IS NULL OR u.status = ${filters.status}::user_status)
         AND (${filters.role}::user_role IS NULL
              OR EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role = ${filters.role}::user_role))
         AND (${filters.verification_status}::verification_status IS NULL
              OR p.verification_status = ${filters.verification_status}::verification_status)
         AND (${afterAt}::timestamptz IS NULL
              OR (u.created_at, u.id) < (${afterAt}::timestamptz, ${after?.id ?? null}::uuid))
       ORDER BY u.created_at DESC, u.id DESC
       LIMIT ${limit + 1}`;
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: page.map((r) => item(r, false)),
      next_cursor:
        rows.length > limit && last
          ? encodeCursor(this.cursorKey, { k: [iso(last.created_at)], id: last.id }, hash)
          : null,
    };
  }

  /**
   * 08 §4.5.2: exactly one of phone (exact, needs an access reason, audited `user.search_phone`
   * with the result ids and never the number), name (case-insensitive substring on the person's
   * name and the professional's search text) or id. Deleted accounts appear only by id.
   */
  async search(
    staff: StaffActor,
    body: AdminUserSearch,
    accessReason: string | null,
  ): Promise<AdminUserSearchResult> {
    const limit = body.limit ?? SEARCH_LIMIT;
    if ('phone' in body) {
      if (!accessReason) throw new ApiError('REASON_REQUIRED', { header: 'X-Access-Reason' });
      const phone = normalisePhone(body.phone);
      if (!phone) {
        throw new ApiError('VALIDATION_FAILED', {
          fields: [{ path: 'phone', rule: 'phone_invalid' }],
        });
      }
      return this.db.db.transaction(async (tx) => {
        const rows = await this.find('phone', phone, limit);
        await this.audit.write(tx, {
          actor: { actorType: 'staff', actorId: staff.staffId, reason: accessReason },
          action: 'user.search_phone',
          entityType: 'user',
          entityId: null,
          after: { result_count: rows.length, result_ids: rows.map((r) => r.id) },
        });
        return { data: rows.map((r) => item(r, true)) };
      });
    }
    if ('name' in body) {
      if (looksLikePhone(body.name)) {
        // "Name field holds a number" (ADM-04): a phone search needs its own field and a reason.
        throw new ApiError('VALIDATION_FAILED', {
          fields: [{ path: 'name', rule: 'name_holds_number' }],
        });
      }
      const rows = await this.find('name', body.name.trim(), limit);
      return { data: rows.map((r) => item(r, true)) };
    }
    const rows = await this.find('id', body.user_id, limit);
    return { data: rows.map((r) => item(r, true)) };
  }

  private find(kind: 'phone' | 'name' | 'id', value: string, limit: number) {
    const pattern = kind === 'name' ? `%${likeLiteral(value.toLowerCase())}%` : null;
    return this.db.sql<PersonRow[]>`
      SELECT u.id, u.name, u.phone,
             (SELECT array_agg(r.role::text ORDER BY r.role) FROM user_roles r WHERE r.user_id = u.id) AS roles,
             u.status, u.suspended_at, p.verification_status, u.created_at, u.last_seen_at
        FROM users u
        LEFT JOIN professionals p ON p.user_id = u.id
       WHERE u.status <> 'pending_consent' AND u.id <> ${LIBRARY_HOLDER_USER_ID}::uuid
         AND CASE ${kind}
               WHEN 'phone' THEN u.phone = ${value} AND u.status <> 'deleted'
               WHEN 'id' THEN u.id = ${kind === 'id' ? value : null}::uuid
               ELSE u.status <> 'deleted'
                    AND (lower(u.name) LIKE ${pattern} OR p.search_text LIKE ${pattern})
             END
       ORDER BY u.created_at DESC, u.id DESC
       LIMIT ${limit}`;
  }

  /** 08 §4.5.3: audited `user.read_private` before data is returned; Support gets the support scope. */
  async record(staff: StaffActor, userId: string, reason: string): Promise<AdminPersonRecord> {
    const scope = staff.role === 'support' ? 'support' : 'full';
    return this.db.db.transaction(async (tx) => {
      const [account] = await this.db.sql<
        {
          id: string;
          name: string | null;
          phone: string | null;
          email: string | null;
          email_verified_at: Date | null;
          status: AdminPersonRecord['account']['status'];
          suspended_at: Date | null;
          suspension_reason_code: AdminPersonRecord['account']['suspension_reason_code'];
          active_role: AdminPersonRecord['account']['active_role'];
          created_at: Date;
          last_seen_at: Date | null;
          deleted_at: Date | null;
          roles: string[] | null;
          suspended_by: string | null;
        }[]
      >`
        SELECT u.id, u.name, u.phone, u.email::text AS email, u.email_verified_at, u.status,
               u.suspended_at, u.suspension_reason_code::text AS suspension_reason_code,
               u.active_role, u.created_at, u.last_seen_at, u.deleted_at,
               (SELECT array_agg(r.role::text ORDER BY r.role) FROM user_roles r WHERE r.user_id = u.id) AS roles,
               (SELECT m.staff_id FROM moderation_actions m
                 WHERE m.subject_user_id = u.id AND m.target_type = 'user' AND m.action = 'suspend'
                 ORDER BY m.created_at DESC LIMIT 1) AS suspended_by
          FROM users u
         WHERE u.id = ${userId} AND u.status <> 'pending_consent' AND u.id <> ${LIBRARY_HOLDER_USER_ID}::uuid`;
      if (!account) throw new ApiError('NOT_FOUND');

      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'user.read_private',
        entityType: 'user',
        entityId: account.id,
        after: { scope },
      });

      const [pro] = await this.db.sql<
        {
          id: string;
          slug: string;
          display_name: string;
          business_name: string | null;
          category_id: string;
          category_name: string;
          verification_status: NonNullable<
            AdminPersonRecord['professional']
          >['verification_status'];
          verified_at: Date | null;
          publishing_suspended_at: Date | null;
          public_profile: boolean;
        }[]
      >`
        SELECT pr.id, pr.slug, pr.display_name, pr.business_name, c.id AS category_id,
               c.name AS category_name, pr.verification_status, pr.verified_at,
               pr.publishing_suspended_at,
               ${this.db.sql.unsafe(professionalPublicSql('pr', 'u'))} AS public_profile
          FROM professionals pr
          JOIN users u ON u.id = pr.user_id
          JOIN categories c ON c.id = pr.primary_category_id
         WHERE pr.user_id = ${account.id} AND pr.deleted_at IS NULL`;

      const [latestCase] = pro
        ? await this.db.sql<{ id: string; kind: string; status: string }[]>`
            SELECT id, kind::text AS kind, status::text AS status FROM verification_cases
             WHERE professional_id = ${pro.id}
             ORDER BY submitted_at DESC LIMIT 1`
        : [];
      const [strikes] = pro
        ? await this.db.sql<{ n: number }[]>`
            SELECT count(*)::int AS n FROM moderation_actions h
             WHERE h.subject_user_id = ${account.id} AND h.source = 'staff' AND h.action = 'hide'
               AND h.reason_code = 'copyright'
               AND NOT EXISTS (SELECT 1 FROM moderation_actions r
                                WHERE r.target_type = h.target_type AND r.target_id = h.target_id
                                  AND r.action = 'restore' AND r.created_at > h.created_at)`
        : [{ n: 0 }];

      const consents = await this.db.sql<
        {
          notice_kind: string;
          notice_version: string;
          action: 'given' | 'withdrawn';
          purposes: string[];
          channel: 'app' | 'website';
          created_at: Date;
        }[]
      >`
        SELECT n.kind::text AS notice_kind, n.version AS notice_version, c.action, c.purposes,
               c.channel, c.created_at
          FROM consents c JOIN legal_notices n ON n.id = c.notice_id
         WHERE c.user_id = ${account.id}
         ORDER BY c.created_at DESC LIMIT 20`;

      const [deletion] = await this.db.sql<
        { status: string; requested_at: Date; execute_after: Date | null }[]
      >`
        SELECT status::text AS status, requested_at, execute_after FROM data_requests
         WHERE user_id = ${account.id} AND kind = 'deletion'
         ORDER BY requested_at DESC LIMIT 1`;

      const tally = async (column: 'subject_user_id' | 'reporter_user_id') => {
        const rows = await this.db.sql<
          {
            id: string;
            reason: AdminPersonRecord['reports_against']['recent'][number]['reason'];
            status: AdminPersonRecord['reports_against']['recent'][number]['status'];
            created_at: Date;
            total: number;
            open: number;
          }[]
        >`
          SELECT id, reason, status, created_at,
                 count(*) OVER ()::int AS total,
                 count(*) FILTER (WHERE status IN ('open', 'in_review')) OVER ()::int AS open
            FROM reports WHERE ${this.db.sql(column)} = ${account.id}
           ORDER BY created_at DESC LIMIT 5`;
        return {
          total: rows[0]?.total ?? 0,
          open: rows[0]?.open ?? 0,
          recent: rows.map((r) => ({
            id: r.id,
            reason: r.reason,
            status: r.status,
            created_at: iso(r.created_at)!,
          })),
        };
      };

      const history = await this.db.sql<
        {
          action: string;
          reason_code: AdminPersonRecord['moderation_history'][number]['reason_code'];
          target_type: string;
          created_at: Date;
          staff_name: string | null;
        }[]
      >`
        SELECT m.action::text AS action, m.reason_code, m.target_type::text AS target_type,
               m.created_at, s.name AS staff_name
          FROM moderation_actions m LEFT JOIN staff s ON s.id = m.staff_id
         WHERE m.subject_user_id = ${account.id}
         ORDER BY m.created_at DESC LIMIT 50`;

      const [radius] = await this.db.sql<
        { conversations: number; projects: number; sessions: number }[]
      >`
        SELECT (SELECT count(*)::int FROM conversations c
                  LEFT JOIN professionals p ON p.id = c.professional_id
                 WHERE c.status IN ('new', 'active')
                   AND (c.homeowner_user_id = ${account.id} OR p.user_id = ${account.id})) AS conversations,
               (SELECT count(*)::int FROM portfolio_projects pp
                  JOIN professionals p ON p.id = pp.professional_id
                 WHERE p.user_id = ${account.id} AND pp.status = 'published'
                   AND pp.deleted_at IS NULL) AS projects,
               (SELECT count(*)::int FROM sessions s
                 WHERE s.user_id = ${account.id} AND s.revoked_at IS NULL
                   AND s.expires_at > now()) AS sessions`;

      // Newest first; deleted projects never show (D-P14-59).
      const projects = pro
        ? await this.db.sql<AdminPersonRecord['projects']>`
            SELECT pp.id, pp.title, pp.status::text AS status,
                   (SELECT count(*)::int FROM portfolio_images pi WHERE pi.project_id = pp.id) AS photos,
                   pp.moderation_hidden_at IS NOT NULL AS moderation_hidden
              FROM portfolio_projects pp
             WHERE pp.professional_id = ${pro.id} AND pp.deleted_at IS NULL
             ORDER BY pp.created_at DESC LIMIT 100`
        : [];
      const [conversations] = await this.db.sql<{ open: number; closed: number }[]>`
        SELECT count(*) FILTER (WHERE c.status IN ('new', 'active'))::int AS open,
               count(*) FILTER (WHERE c.status NOT IN ('new', 'active'))::int AS closed
          FROM conversations c LEFT JOIN professionals p ON p.id = c.professional_id
         WHERE c.homeowner_user_id = ${account.id} OR p.user_id = ${account.id}`;

      const roles = (account.roles ?? []) as AdminPersonRecord['account']['roles'];
      return {
        scope,
        account: {
          id: account.id,
          name: account.name,
          phone_masked: account.phone ? maskIndianPhone(account.phone) : null,
          email_masked: account.email ? maskEmail(account.email) : null,
          email_verified: account.email_verified_at !== null,
          status: account.status,
          suspended_at: iso(account.suspended_at),
          suspension_reason_code: account.suspension_reason_code,
          suspended_by_you:
            account.status === 'suspended' && account.suspended_by === staff.staffId,
          roles,
          active_role: account.active_role,
          created_at: iso(account.created_at)!,
          last_seen_at: iso(account.last_seen_at),
          deleted_at: iso(account.deleted_at),
        },
        professional: pro
          ? {
              id: pro.id,
              slug: pro.slug,
              display_name: pro.display_name,
              business_name: pro.business_name,
              primary_category: { id: pro.category_id, name: pro.category_name },
              verification_status: pro.verification_status,
              verified_at: iso(pro.verified_at),
              publishing_suspended_at: iso(pro.publishing_suspended_at),
              copyright_strikes: strikes?.n ?? 0,
              // Support sees the status only (08 §5 row 15, D-P7-39).
              latest_case: latestCase
                ? scope === 'support'
                  ? { status: latestCase.status }
                  : latestCase
                : null,
            }
          : null,
        consents: consents.map((c) => ({ ...c, created_at: iso(c.created_at)! })),
        deletion: deletion
          ? {
              status: deletion.status,
              requested_at: iso(deletion.requested_at)!,
              execute_after: iso(deletion.execute_after),
            }
          : null,
        reports_against: await tally('subject_user_id'),
        reports_by: await tally('reporter_user_id'),
        moderation_history: history.map((m) => ({ ...m, created_at: iso(m.created_at)! })),
        blast_radius: {
          open_conversations: radius!.conversations,
          published_projects: radius!.projects,
          public_profile: pro?.public_profile ?? false,
          active_sessions: radius!.sessions,
        },
        projects: projects.map((p) => ({ ...p })),
        activity: {
          conversations_open: conversations?.open ?? 0,
          conversations_closed: conversations?.closed ?? 0,
        },
      };
    });
  }

  /**
   * 08 §4.5.4: one phone or email, audited `user.reveal_phone` or `user.reveal_email` with the
   * field only, answered no-store by the controller. 409 `INVALID_STATE` when there is no value
   * (an erased or never-given email, a deleted account).
   */
  async reveal(
    staff: StaffActor,
    userId: string,
    body: AdminRevealRequest,
    reason: string,
  ): Promise<AdminRevealResult> {
    return this.db.db.transaction(async (tx) => {
      const [row] = await this.db.sql<{ phone: string | null; email: string | null }[]>`
        SELECT phone, email::text AS email FROM users
         WHERE id = ${userId} AND status <> 'pending_consent' AND id <> ${LIBRARY_HOLDER_USER_ID}::uuid`;
      if (!row) throw new ApiError('NOT_FOUND');
      const value = body.field === 'phone' ? row.phone : row.email;
      if (!value) throw new ApiError('INVALID_STATE', { reason: 'no_value' });
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: body.field === 'phone' ? 'user.reveal_phone' : 'user.reveal_email',
        entityType: 'user',
        entityId: userId,
        after: { field: body.field },
      });
      return { field: body.field, value };
    });
  }
}
