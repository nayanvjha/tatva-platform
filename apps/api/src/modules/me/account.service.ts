import { Inject, Injectable } from '@nestjs/common';
import type { Me, RoleAddResult, UpdateMe } from '@tatva/contracts';
import { type DbHandle, schema } from '@tatva/db';
import { eq, sql } from 'drizzle-orm';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { SessionService } from '../auth/session.service';
import { MeService } from './me.service';

type Role = 'homeowner' | 'professional';

/** Name, roles and active role (08 §2.2; REQ-AUTH-009, REQ-ROLE-001 to 004). */
@Injectable()
export class AccountService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly me: MeService,
    private readonly audit: AuditService,
    private readonly sessions: SessionService,
    private readonly events: ServerEventsService,
  ) {}

  async update(userId: string, body: UpdateMe): Promise<Me> {
    return this.db.db.transaction(async (tx) => {
      const [before] = await tx.select().from(schema.users).where(eq(schema.users.id, userId));
      if (!before) throw new ApiError('SESSION_EXPIRED');
      const set: Partial<typeof schema.users.$inferInsert> = {};
      const changed: string[] = [];
      if (body.name !== undefined && body.name !== before.name) {
        set.name = body.name;
        changed.push('name');
      }
      if (body.locale !== undefined && body.locale !== before.locale) {
        set.locale = body.locale;
        changed.push('locale');
      }
      if (body.contact_warning_seen && !before.contactWarningSeenAt) {
        set.contactWarningSeenAt = new Date();
        changed.push('contact_warning_seen');
      }
      if (changed.length > 0) {
        await tx.update(schema.users).set(set).where(eq(schema.users.id, userId));
        await this.audit.write(tx, {
          actor: { actorType: 'user', actorId: userId },
          action: 'user.update',
          entityType: 'user',
          entityId: userId,
          // Personal values are redacted by the audit writer; field names stay readable.
          after: Object.fromEntries(
            changed.map((f) => [f, f === 'name' ? body.name : f === 'locale' ? body.locale : true]),
          ),
        });
      }
      return this.me.build(userId, tx);
    });
  }

  async addRole(userId: string, sessionId: string, role: Role): Promise<RoleAddResult> {
    return this.db.db.transaction(async (tx) => {
      const [user] = await tx.select().from(schema.users).where(eq(schema.users.id, userId));
      if (!user) throw new ApiError('SESSION_EXPIRED');
      if (!user.name)
        throw new ApiError('VALIDATION_FAILED', {
          fields: [{ path: 'add', rule: 'name_required' }],
        });
      const inserted = await tx
        .insert(schema.userRoles)
        .values({ userId, role })
        .onConflictDoNothing()
        .returning({ role: schema.userRoles.role });
      if (inserted.length === 0) throw new ApiError('ROLE_ALREADY_HELD');
      const isFirst = user.activeRole === null;
      if (isFirst)
        await tx.update(schema.users).set({ activeRole: role }).where(eq(schema.users.id, userId));
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: userId },
        action: 'user.role_add',
        entityType: 'user',
        entityId: userId,
        after: { role, is_first_role: isFirst },
      });
      // 13 §2.3.1: a role was added; the first one completes the sign-up.
      const actor = { userId, role: isFirst ? role : user.activeRole };
      await this.events.write(tx, actor, 'role_selected', { role, is_first_role: isFirst });
      if (isFirst) await this.events.write(tx, actor, 'signup_completed', { role });
      const session = await this.sessions.rotate(tx, sessionId);
      return {
        user: await this.me.build(userId, tx),
        session: { token: session.token, expires_at: session.expiresAt.toISOString() },
      };
    });
  }

  async switchRole(userId: string, role: Role): Promise<Me> {
    return this.db.db.transaction(async (tx) => {
      const held = await tx
        .select({ role: schema.userRoles.role })
        .from(schema.userRoles)
        .where(eq(schema.userRoles.userId, userId));
      if (!held.some((r) => r.role === role)) throw new ApiError('ROLE_NOT_HELD');
      const [user] = await tx
        .select({ activeRole: schema.users.activeRole })
        .from(schema.users)
        .where(eq(schema.users.id, userId));
      if (user?.activeRole !== role) {
        await tx
          .update(schema.users)
          .set({ activeRole: role, updatedAt: sql`now()` })
          .where(eq(schema.users.id, userId));
        await this.audit.write(tx, {
          actor: { actorType: 'user', actorId: userId },
          action: 'user.role_switch',
          entityType: 'user',
          entityId: userId,
          before: { active_role: user?.activeRole ?? null },
          after: { active_role: role },
        });
        if (user?.activeRole) {
          await this.events.write(tx, { userId, role }, 'role_switched', {
            from_role: user.activeRole,
            to_role: role,
          });
        }
      }
      return this.me.build(userId, tx);
    });
  }
}
