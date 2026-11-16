import { Inject, Injectable } from '@nestjs/common';
import {
  type CreatePlanShare,
  type InvitePlanMember,
  type PlanMember,
  type PlanMemberRole,
  type PlanShareCreated,
  type PlanShareList,
  type SharedPlan,
  type SharedPlanList,
  type UpdatePlanMember,
  PLAN_SHARE_EXPIRY_DAYS,
  PlanShareToken,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import type { UserActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { OtpService } from '../auth/otp.service';
import { blockedBetween, type Runner } from '../conversations/conversation-views';
import { NTF } from '../notifications/catalogue';
import { NotificationService } from '../notifications/notification.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { planAccess } from './plan-access';
import { PlansService } from './plans.service';

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');
const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] || null;
export const hashShareToken = (token: string) => createHash('sha256').update(token).digest('hex');

interface MemberRow {
  id: string;
  plan_id: string;
  user_id: string | null;
  role: PlanMemberRole;
  status: PlanMember['status'];
  invited_phone_last4: string | null;
  name: string | null;
  created_at: string | Date;
}

/**
 * BF-140 running DS-059: view-only links and invitations by phone number. Owner-only actions go
 * through `planAccess(need: 'owner')`; an editor, a commenter or a viewer gets 404 for them, as for a
 * plan they are not on. Tokens: 32 random bytes as base64url, shown once, only the sha256 hex kept.
 * Invitations to a number with no account keep only the phone hash (the auth module's method, so a
 * sign-in can match it) and the last four digits. Tatva sends no SMS for an invitation (D-DS row).
 * Nothing here writes a token, a phone number or a plan title to a log, an event or an audit entry.
 */
@Injectable()
export class PlanSharesService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly plans: PlansService,
    private readonly settings: SettingsService,
    private readonly otp: OtpService,
    private readonly notifications: NotificationService,
    private readonly audit: AuditService,
    private readonly events: ServerEventsService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private limits() {
    return this.settings.get(SETTING.planShareLimits.key, SETTING.planShareLimits.schema);
  }

  private toMember(r: MemberRow): PlanMember {
    return {
      id: r.id,
      role: r.role,
      status: r.status,
      first_name: r.user_id ? firstName(r.name) : null,
      phone_last4: r.user_id ? null : r.invited_phone_last4,
      pending_account: r.user_id === null,
      created_at: iso(r.created_at),
    };
  }

  async list(actor: UserActor, planId: string): Promise<PlanShareList> {
    await this.plans.assertOn();
    await planAccess(this.db, actor.userId, planId, 'owner');
    const limits = await this.limits();
    const links = (await this.db.execute(sql`
      SELECT id, created_at, expires_at FROM plan_shares
       WHERE plan_id = ${planId} AND kind = 'link' AND revoked_at IS NULL
         AND (expires_at IS NULL OR expires_at > now())
       ORDER BY created_at DESC`)) as unknown as {
      id: string;
      created_at: string | Date;
      expires_at: string | Date | null;
    }[];
    const conversations = (await this.db.execute(sql`
      SELECT id, conversation_id, created_at FROM plan_shares
       WHERE plan_id = ${planId} AND kind = 'conversation' AND revoked_at IS NULL
       ORDER BY created_at DESC`)) as unknown as {
      id: string;
      conversation_id: string;
      created_at: string | Date;
    }[];
    const members = (await this.db.execute(sql`
      SELECT m.id, m.plan_id, m.user_id, m.role, m.status, m.invited_phone_last4, m.created_at, u.name
        FROM plan_members m LEFT JOIN users u ON u.id = m.user_id
       WHERE m.plan_id = ${planId} AND m.status IN ('invited', 'active')
       ORDER BY m.created_at`)) as unknown as MemberRow[];
    return {
      links: links.map((l) => ({
        id: l.id,
        created_at: iso(l.created_at),
        expires_at: l.expires_at ? iso(l.expires_at) : null,
      })),
      members: members.map((m) => this.toMember(m)),
      conversations: conversations.map((c) => ({
        id: c.id,
        conversation_id: c.conversation_id,
        created_at: iso(c.created_at),
      })),
      limits: { members_per_plan: limits.members_per_plan, links_per_plan: limits.links_per_plan },
    };
  }

  /** A new view-only link. The token is in the answer once; only its hash is stored. */
  async createLink(
    actor: UserActor,
    planId: string,
    body: CreatePlanShare,
  ): Promise<PlanShareCreated> {
    await this.plans.assertOn();
    const me = actor.userId;
    const limits = await this.limits();
    return this.db.transaction(async (tx) => {
      await planAccess(tx, me, planId, 'owner', true);
      const [count] = (await tx.execute(sql`
        SELECT count(*)::int AS n FROM plan_shares
         WHERE plan_id = ${planId} AND kind = 'link' AND revoked_at IS NULL
           AND (expires_at IS NULL OR expires_at > now())`)) as unknown as { n: number }[];
      if (Number(count?.n ?? 0) >= limits.links_per_plan)
        throw new ApiError('PLAN_SHARE_LIMIT_REACHED', { limit: limits.links_per_plan });
      const token = randomBytes(32).toString('base64url');
      const days = PLAN_SHARE_EXPIRY_DAYS[body.expiry];
      const [row] = (await tx.execute(sql`
        INSERT INTO plan_shares (plan_id, kind, token_hash, expires_at, created_by)
        VALUES (${planId}, 'link', ${hashShareToken(token)},
                ${days === null ? null : sql`now() + make_interval(days => ${days})`}, ${me})
        RETURNING id, expires_at`)) as unknown as {
        id: string;
        expires_at: string | Date | null;
      }[];
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'plan_share.link_create',
        entityType: 'home_plan',
        entityId: planId,
        after: { share_id: row!.id, expiry: body.expiry },
      });
      await this.events.write(
        tx,
        { userId: me, role: actor.activeRole },
        'plan_share_link_created',
        { plan_id: planId, expiry: body.expiry },
      );
      return {
        share_id: row!.id,
        token,
        expires_at: row!.expires_at ? iso(row!.expires_at) : null,
      };
    });
  }

  /** Stops a link or a conversation share at once (`revoked_at`); the row stays as history. */
  async revoke(actor: UserActor, planId: string, shareId: string): Promise<void> {
    await this.plans.assertOn();
    const me = actor.userId;
    await this.db.transaction(async (tx) => {
      await planAccess(tx, me, planId, 'owner', true);
      const rows = (await tx.execute(sql`
        UPDATE plan_shares SET revoked_at = now()
         WHERE id = ${shareId} AND plan_id = ${planId} AND revoked_at IS NULL
        RETURNING kind`)) as unknown as { kind: string }[];
      if (!rows[0]) throw new ApiError('NOT_FOUND');
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'plan_share.revoke',
        entityType: 'home_plan',
        entityId: planId,
        after: { share_id: shareId, kind: rows[0].kind },
      });
      if (rows[0].kind === 'link')
        await this.events.write(
          tx,
          { userId: me, role: actor.activeRole },
          'plan_share_link_revoked',
          { plan_id: planId },
        );
    });
  }

  /**
   * Invites a phone number to a role. An active member with that number gets an `invited` row and an
   * in-app notice; any other number is kept as a pending invite by hash and last four digits, and
   * appears when that number signs in (`attachPending`). No SMS is sent.
   */
  async invite(actor: UserActor, planId: string, body: InvitePlanMember): Promise<PlanMember> {
    await this.plans.assertOn();
    const me = actor.userId;
    const phone = this.otp.normalise(body.phone);
    const hash = this.otp.phoneHash(phone);
    const limits = await this.limits();
    return this.db.transaction(async (tx) => {
      const { plan } = await planAccess(tx, me, planId, 'owner', true);
      const [owner] = (await tx.execute(sql`
        SELECT phone, name FROM users WHERE id = ${me}`)) as unknown as {
        phone: string | null;
        name: string | null;
      }[];
      if (owner?.phone && owner.phone === phone) throw new ApiError('PLAN_INVITE_OWN_NUMBER');
      const [counts] = (await tx.execute(sql`
        SELECT (SELECT count(*)::int FROM plan_members
                 WHERE plan_id = ${planId} AND status IN ('invited', 'active')) AS on_plan,
               (SELECT count(*)::int FROM plan_members
                 WHERE invited_by = ${me} AND created_at > now() - interval '1 day') AS today`)) as unknown as {
        on_plan: number;
        today: number;
      }[];
      if (Number(counts?.on_plan ?? 0) >= limits.members_per_plan)
        throw new ApiError('PLAN_SHARE_LIMIT_REACHED', { limit: limits.members_per_plan });
      if (Number(counts?.today ?? 0) >= limits.invites_per_owner_per_day)
        throw new ApiError('PLAN_SHARE_LIMIT_REACHED', {
          limit: limits.invites_per_owner_per_day,
        });
      const [found] = (await tx.execute(sql`
        SELECT id FROM users
         WHERE phone = ${phone} AND deleted_at IS NULL AND status IN ('active', 'suspended')
         LIMIT 1`)) as unknown as { id: string }[];
      if (found) {
        // A blocked pair (either way) cannot be invited: the generic not-found answer.
        if (await blockedBetween(tx, me, found.id)) throw new ApiError('NOT_FOUND');
      }
      const existing = (await tx.execute(sql`
        SELECT 1 FROM plan_members
         WHERE plan_id = ${planId} AND status IN ('invited', 'active')
           AND (${found ? sql`user_id = ${found.id}` : sql`false`} OR invited_phone_hash = ${hash})
         LIMIT 1`)) as unknown as unknown[];
      if (existing.length) throw new ApiError('PLAN_MEMBER_EXISTS');
      const [row] = (await tx.execute(
        found
          ? sql`
            INSERT INTO plan_members (plan_id, user_id, role, invited_by)
            VALUES (${planId}, ${found.id}, ${body.role}, ${me})
            RETURNING id, plan_id, user_id, role, status, invited_phone_last4, created_at`
          : sql`
            INSERT INTO plan_members (plan_id, invited_phone_hash, invited_phone_last4, role, invited_by)
            VALUES (${planId}, ${hash}, ${phone.slice(-4)}, ${body.role}, ${me})
            RETURNING id, plan_id, user_id, role, status, invited_phone_last4, created_at`,
      )) as unknown as MemberRow[];
      const member = row!;
      if (found) {
        await this.notifications.emit(tx, {
          userId: found.id,
          copy: NTF.planShared(firstName(owner?.name) ?? 'Someone', plan.id),
          entity: { type: 'home_plan', id: plan.id },
          dedupeKey: `planinvite:${member.id}`,
          actorUserId: me,
        });
      }
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'plan_member.invite',
        entityType: 'home_plan',
        entityId: planId,
        after: { member_id: member.id, role: body.role, pending_account: !found },
      });
      await this.events.write(tx, { userId: me, role: actor.activeRole }, 'plan_member_invited', {
        plan_id: planId,
        role: body.role,
        pending_account: !found,
      });
      const [named] = (await tx.execute(sql`
        SELECT name FROM users WHERE id = ${member.user_id}`)) as unknown as {
        name: string | null;
      }[];
      return this.toMember({ ...member, name: named?.name ?? null });
    });
  }

  async updateMember(
    actor: UserActor,
    planId: string,
    memberId: string,
    body: UpdatePlanMember,
  ): Promise<PlanMember> {
    await this.plans.assertOn();
    const me = actor.userId;
    return this.db.transaction(async (tx) => {
      await planAccess(tx, me, planId, 'owner', true);
      const [row] = (await tx.execute(sql`
        UPDATE plan_members SET role = ${body.role}
         WHERE id = ${memberId} AND plan_id = ${planId} AND status IN ('invited', 'active')
        RETURNING id, plan_id, user_id, role, status, invited_phone_last4, created_at`)) as unknown as MemberRow[];
      if (!row) throw new ApiError('NOT_FOUND');
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'plan_member.role_change',
        entityType: 'home_plan',
        entityId: planId,
        after: { member_id: memberId, role: body.role },
      });
      const [named] = (await tx.execute(sql`
        SELECT name FROM users WHERE id = ${row.user_id}`)) as unknown as { name: string | null }[];
      return this.toMember({ ...row, name: named?.name ?? null });
    });
  }

  /** The owner removes anyone at once; a member removes themself ("leave"). Anyone else: 404. */
  async removeMember(actor: UserActor, planId: string, memberId: string): Promise<void> {
    await this.plans.assertOn();
    const me = actor.userId;
    await this.db.transaction(async (tx) => {
      const [row] = (await tx.execute(sql`
        SELECT m.user_id, p.owner_user_id FROM plan_members m
          JOIN home_plans p ON p.id = m.plan_id AND p.deleted_at IS NULL
         WHERE m.id = ${memberId} AND m.plan_id = ${planId} AND m.status IN ('invited', 'active')
         FOR UPDATE OF m`)) as unknown as { user_id: string | null; owner_user_id: string }[];
      if (!row) throw new ApiError('NOT_FOUND');
      const owner = row.owner_user_id === me;
      if (!owner && row.user_id !== me) throw new ApiError('NOT_FOUND');
      await tx.execute(sql`
        UPDATE plan_members SET status = ${owner ? 'removed' : 'left'}, removed_at = now()
         WHERE id = ${memberId}`);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: owner ? 'plan_member.remove' : 'plan_member.leave',
        entityType: 'home_plan',
        entityId: planId,
        after: { member_id: memberId },
      });
    });
  }

  /**
   * Attaches pending invitations made to this person's number before they had an account (or before
   * they signed in on this device). Done on read, when they open "Shared with me" or answer an
   * invitation (D-DS row: no change to the sign-in flow). The hash and last four digits are cleared
   * once the row names the person.
   */
  async attachPending(runner: Runner, userId: string): Promise<void> {
    const [me] = (await runner.execute(sql`
      SELECT phone FROM users WHERE id = ${userId} AND deleted_at IS NULL`)) as unknown as {
      phone: string | null;
    }[];
    if (!me?.phone) return;
    const hash = this.otp.phoneHash(me.phone);
    await runner.execute(sql`
      UPDATE plan_members m SET user_id = ${userId}, invited_phone_hash = NULL, invited_phone_last4 = NULL
       WHERE m.invited_phone_hash = ${hash} AND m.user_id IS NULL AND m.status = 'invited'
         AND NOT EXISTS (SELECT 1 FROM home_plans p WHERE p.id = m.plan_id AND p.owner_user_id = ${userId})
         AND NOT EXISTS (SELECT 1 FROM plan_members o
                          WHERE o.plan_id = m.plan_id AND o.user_id = ${userId}
                            AND o.status IN ('invited', 'active'))`);
  }

  async sharedWithMe(actor: UserActor): Promise<SharedPlanList> {
    await this.plans.assertOn();
    await this.attachPending(this.db, actor.userId);
    const rows = (await this.db.execute(sql`
      SELECT m.id AS member_id, p.id AS plan_id, p.title, m.role, m.status, u.name AS owner_name, p.updated_at
        FROM plan_members m
        JOIN home_plans p ON p.id = m.plan_id AND p.deleted_at IS NULL AND p.current_version >= 1
        JOIN users u ON u.id = p.owner_user_id
       WHERE m.user_id = ${actor.userId} AND m.status IN ('invited', 'active')
       ORDER BY p.updated_at DESC, p.id DESC
       LIMIT 100`)) as unknown as {
      member_id: string;
      plan_id: string;
      title: string;
      role: PlanMemberRole;
      status: 'invited' | 'active';
      owner_name: string | null;
      updated_at: string | Date;
    }[];
    return {
      items: rows.map((r) => ({
        member_id: r.member_id,
        plan_id: r.plan_id,
        title: r.title,
        role: r.role,
        status: r.status,
        owner_first_name: firstName(r.owner_name),
        updated_at: iso(r.updated_at),
      })),
    };
  }

  /** The invitee accepts (the role starts at once) or declines their own open invitation. */
  async respond(actor: UserActor, memberId: string, accept: boolean): Promise<SharedPlanList> {
    await this.plans.assertOn();
    await this.attachPending(this.db, actor.userId);
    const rows = (await this.db.execute(sql`
      UPDATE plan_members m SET status = ${accept ? 'active' : 'declined'}, responded_at = now()
        FROM home_plans p
       WHERE m.id = ${memberId} AND m.user_id = ${actor.userId} AND m.status = 'invited'
         AND p.id = m.plan_id AND p.deleted_at IS NULL
      RETURNING m.id`)) as unknown as unknown[];
    if (!rows.length) throw new ApiError('NOT_FOUND');
    return this.sharedWithMe(actor);
  }

  /**
   * The link holder's read: the current version only, no owner identity, no history, no members.
   * Malformed, unknown, revoked, expired, a deleted plan or the switch off: one answer,
   * PLAN_SHARE_NOT_FOUND (404), the same for every case.
   */
  async sharedRead(token: string): Promise<SharedPlan> {
    const notFound = () => new ApiError('PLAN_SHARE_NOT_FOUND');
    if (!PlanShareToken.safeParse(token).success) throw notFound();
    if (!(await this.plans.status()).enabled) throw notFound();
    const rows = (await this.db.execute(sql`
      SELECT p.id, p.title, p.current_version, p.updated_at, v.scene, v.findings, v.errors,
             v.warnings, v.status
        FROM plan_shares s
        JOIN home_plans p ON p.id = s.plan_id AND p.deleted_at IS NULL
        JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = p.current_version
       WHERE s.token_hash = ${hashShareToken(token)} AND s.kind = 'link' AND s.revoked_at IS NULL
         AND (s.expires_at IS NULL OR s.expires_at > now())`)) as unknown as Parameters<
      PlansService['toDetail']
    >[0][];
    const row = rows[0];
    if (!row) throw notFound();
    return toShared(this.plans.toDetail(row));
  }
}

/** The shared shape of a plan detail: drops ids, the project, counts and the caller's role. */
export function toShared(d: ReturnType<PlansService['toDetail']>): SharedPlan {
  return {
    title: d.title,
    version: d.current_version,
    status: d.status,
    scene: d.scene,
    findings: d.findings,
    ladder: d.ladder,
    updated_at: d.updated_at,
  };
}
