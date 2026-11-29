import { Inject, Injectable } from '@nestjs/common';
import type {
  ProjectMember,
  ProjectMemberInvite,
  ProjectMemberList,
  ProjectMemberPatch,
  ProjectMemberRole,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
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
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { projectAccess } from './project-access';

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');
const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] || null;

interface MemberRow {
  id: string;
  user_id: string | null;
  role: ProjectMemberRole;
  status: ProjectMember['status'];
  invited_phone_last4: string | null;
  name: string | null;
  created_at: string | Date;
}

/**
 * G-10: people on a home project, as plan members (0053, `PlanSharesService`). Only the owner
 * invites, changes roles and removes; a member may leave. An invitation to a number with no
 * account keeps only the phone hash (the auth module's method) and the last four digits, and
 * attaches when that number signs in and opens Projects. No SMS is sent. Nothing here writes a
 * phone number, a project name or a name to a log, an event or an audit entry.
 */
@Injectable()
export class ProjectMembersService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly features: FeatureFlagsService,
    private readonly settings: SettingsService,
    private readonly otp: OtpService,
    private readonly notifications: NotificationService,
    private readonly audit: AuditService,
    private readonly events: ServerEventsService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private async assertOn(): Promise<void> {
    if (!(await this.features.isOn('project_spine'))) throw new ApiError('FEATURE_OFF');
  }

  private maxMembers() {
    return this.settings.get(SETTING.projectsMaxMembers.key, SETTING.projectsMaxMembers.schema);
  }

  private toMember(r: MemberRow): ProjectMember {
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

  private async memberRow(runner: Runner, id: string): Promise<ProjectMember> {
    const [r] = (await runner.execute(sql`
      SELECT m.id, m.user_id, m.role, m.status, m.invited_phone_last4, m.created_at, u.name
        FROM project_members m LEFT JOIN users u ON u.id = m.user_id
       WHERE m.id = ${id}`)) as unknown as MemberRow[];
    if (!r) throw new ApiError('PROJECT_NOT_FOUND');
    return this.toMember(r);
  }

  async list(actor: UserActor, projectId: string): Promise<ProjectMemberList> {
    await this.assertOn();
    const head = await projectAccess(this.db, actor.userId, projectId, 'view');
    const owner = head.role === 'owner';
    const rows = (await this.db.execute(sql`
      SELECT m.id, m.user_id, m.role, m.status, m.invited_phone_last4, m.created_at, u.name
        FROM project_members m LEFT JOIN users u ON u.id = m.user_id
       WHERE m.project_id = ${projectId}
         AND m.status IN ${owner ? sql`('invited', 'active')` : sql`('active')`}
       ORDER BY m.created_at, m.id`)) as unknown as MemberRow[];
    const [o] = (await this.db.execute(sql`
      SELECT name FROM users WHERE id = ${head.owner_user_id}`)) as unknown as {
      name: string | null;
    }[];
    const self = rows.find((r) => r.user_id === actor.userId && r.status === 'active');
    return {
      owner_first_name: firstName(o?.name),
      viewer_member_id: owner ? null : (self?.id ?? null),
      // Members other than the owner see first names only, never a pending number's digits.
      data: rows.map((r) => {
        const m = this.toMember(r);
        return owner ? m : { ...m, phone_last4: null };
      }),
      viewer_role: head.role,
      max_members: await this.maxMembers(),
    };
  }

  async invite(
    actor: UserActor,
    projectId: string,
    body: ProjectMemberInvite,
  ): Promise<ProjectMember> {
    await this.assertOn();
    const me = actor.userId;
    const phone = this.otp.normalise(body.phone);
    const hash = this.otp.phoneHash(phone);
    const max = await this.maxMembers();
    return this.db.transaction(async (tx) => {
      await projectAccess(tx, me, projectId, 'owner', { lock: true });
      const [owner] = (await tx.execute(sql`
        SELECT phone, name FROM users WHERE id = ${me}`)) as unknown as {
        phone: string | null;
        name: string | null;
      }[];
      if (owner?.phone && owner.phone === phone) throw new ApiError('PLAN_INVITE_OWN_NUMBER');
      const [count] = (await tx.execute(sql`
        SELECT count(*)::int AS n FROM project_members
         WHERE project_id = ${projectId} AND status IN ('invited', 'active')`)) as unknown as {
        n: number;
      }[];
      if (Number(count?.n ?? 0) >= max) throw new ApiError('MEMBER_LIMIT_REACHED', { limit: max });
      const [found] = (await tx.execute(sql`
        SELECT id FROM users
         WHERE phone = ${phone} AND deleted_at IS NULL AND status IN ('active', 'suspended')
         LIMIT 1`)) as unknown as { id: string }[];
      if (found && (await blockedBetween(tx, me, found.id)))
        throw new ApiError('PROJECT_NOT_FOUND');
      const existing = (await tx.execute(sql`
        SELECT 1 FROM project_members
         WHERE project_id = ${projectId} AND status IN ('invited', 'active')
           AND (${found ? sql`user_id = ${found.id}` : sql`false`} OR invited_phone_hash = ${hash})
         LIMIT 1`)) as unknown as unknown[];
      if (existing.length) throw new ApiError('PLAN_MEMBER_EXISTS');
      const [row] = (await tx.execute(
        found
          ? sql`INSERT INTO project_members (project_id, user_id, role, invited_by)
                VALUES (${projectId}, ${found.id}, ${body.role}, ${me}) RETURNING id`
          : sql`INSERT INTO project_members (project_id, invited_phone_hash, invited_phone_last4, role, invited_by)
                VALUES (${projectId}, ${hash}, ${phone.slice(-4)}, ${body.role}, ${me}) RETURNING id`,
      )) as unknown as { id: string }[];
      const id = row!.id;
      if (found) {
        await this.notifications.emit(tx, {
          userId: found.id,
          copy: NTF.projectInvited(firstName(owner?.name) ?? 'Someone'),
          entity: { type: 'home_project', id: projectId },
          dedupeKey: `projectinvite:${id}`,
          actorUserId: me,
        });
      }
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'project_member.invite',
        entityType: 'home_project',
        entityId: projectId,
        after: { member_id: id, role: body.role, pending_account: !found },
      });
      await this.events.write(
        tx,
        { userId: me, role: actor.activeRole },
        'project_member_invited',
        {
          project_id: projectId,
          role: body.role,
          pending_account: !found,
        },
      );
      return this.memberRow(tx, id);
    });
  }

  async update(
    actor: UserActor,
    projectId: string,
    memberId: string,
    body: ProjectMemberPatch,
  ): Promise<ProjectMember> {
    await this.assertOn();
    return this.db.transaction(async (tx) => {
      await projectAccess(tx, actor.userId, projectId, 'owner', { lock: true });
      const rows = (await tx.execute(sql`
        UPDATE project_members SET role = ${body.role}
         WHERE id = ${memberId} AND project_id = ${projectId} AND status IN ('invited', 'active')
        RETURNING id`)) as unknown as unknown[];
      if (!rows.length) throw new ApiError('PROJECT_NOT_FOUND');
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: actor.userId },
        action: 'project_member.role_change',
        entityType: 'home_project',
        entityId: projectId,
        after: { member_id: memberId, role: body.role },
      });
      return this.memberRow(tx, memberId);
    });
  }

  /** The owner removes anyone; a member removes themself ("leave"). Anyone else: 404. */
  async remove(actor: UserActor, projectId: string, memberId: string): Promise<void> {
    await this.assertOn();
    const me = actor.userId;
    await this.db.transaction(async (tx) => {
      const [row] = (await tx.execute(sql`
        SELECT m.user_id, hp.owner_user_id FROM project_members m
          JOIN home_projects hp ON hp.id = m.project_id AND hp.deleted_at IS NULL
         WHERE m.id = ${memberId} AND m.project_id = ${projectId} AND m.status IN ('invited', 'active')
         FOR UPDATE OF m`)) as unknown as { user_id: string | null; owner_user_id: string }[];
      if (!row) throw new ApiError('PROJECT_NOT_FOUND');
      const owner = row.owner_user_id === me;
      if (!owner && row.user_id !== me) throw new ApiError('PROJECT_NOT_FOUND');
      await tx.execute(sql`
        UPDATE project_members SET status = ${owner ? 'removed' : 'left'}, removed_at = now()
         WHERE id = ${memberId}`);
      if (owner && row.user_id) {
        await this.notifications.emit(tx, {
          userId: row.user_id,
          copy: NTF.projectMemberRemoved(),
          entity: { type: 'home_project', id: projectId },
          dedupeKey: `projectremoved:${memberId}`,
          actorUserId: me,
        });
      }
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: owner ? 'project_member.remove' : 'project_member.leave',
        entityType: 'home_project',
        entityId: projectId,
        after: { member_id: memberId },
      });
    });
  }

  /**
   * Attaches invitations made to this person's number before they had an account. Done on read
   * (Projects list, answering an invitation), as plan invites do; the hash and digits are cleared.
   */
  async attachPending(runner: Runner, userId: string): Promise<void> {
    const [me] = (await runner.execute(sql`
      SELECT phone FROM users WHERE id = ${userId} AND deleted_at IS NULL`)) as unknown as {
      phone: string | null;
    }[];
    if (!me?.phone) return;
    const hash = this.otp.phoneHash(me.phone);
    await runner.execute(sql`
      UPDATE project_members m SET user_id = ${userId}, invited_phone_hash = NULL, invited_phone_last4 = NULL
       WHERE m.invited_phone_hash = ${hash} AND m.user_id IS NULL AND m.status = 'invited'
         AND NOT EXISTS (SELECT 1 FROM home_projects hp WHERE hp.id = m.project_id AND hp.owner_user_id = ${userId})
         AND NOT EXISTS (SELECT 1 FROM project_members o
                          WHERE o.project_id = m.project_id AND o.user_id = ${userId}
                            AND o.status IN ('invited', 'active'))`);
  }

  /** The invitee accepts (the role starts at once) or declines their own open invitation. */
  async respond(actor: UserActor, memberId: string, accept: boolean): Promise<ProjectMember> {
    await this.assertOn();
    await this.attachPending(this.db, actor.userId);
    return this.db.transaction(async (tx) => {
      const [row] = (await tx.execute(sql`
        UPDATE project_members m SET status = ${accept ? 'active' : 'declined'}, responded_at = now()
          FROM home_projects hp
         WHERE m.id = ${memberId} AND m.user_id = ${actor.userId} AND m.status = 'invited'
           AND hp.id = m.project_id AND hp.deleted_at IS NULL
        RETURNING m.project_id, hp.owner_user_id`)) as unknown as {
        project_id: string;
        owner_user_id: string;
      }[];
      if (!row) throw new ApiError('PROJECT_NOT_FOUND');
      if (accept) {
        const [me] = (await tx.execute(sql`
          SELECT name FROM users WHERE id = ${actor.userId}`)) as unknown as {
          name: string | null;
        }[];
        await this.notifications.emit(tx, {
          userId: row.owner_user_id,
          copy: NTF.projectInviteAccepted(firstName(me?.name) ?? 'Someone', row.project_id),
          entity: { type: 'home_project', id: row.project_id },
          dedupeKey: `projectaccepted:${memberId}`,
          actorUserId: actor.userId,
        });
      }
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: actor.userId },
        action: accept ? 'project_member.accept' : 'project_member.decline',
        entityType: 'home_project',
        entityId: row.project_id,
        after: { member_id: memberId },
      });
      return this.memberRow(tx, memberId);
    });
  }
}
