import { Inject, Injectable } from '@nestjs/common';
import { LOCKS_MAX, type Lock, type PlanLockList, type PlanLockView } from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import { AuditService } from '../../common/audit/audit.service';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import type { Runner } from '../conversations/conversation-views';
import { planAccess } from './plan-access';
import { readStoredPlan } from './plan-store';

/**
 * Scenario 2 W1.07: the locks a plan keeps, on the server. Anyone who can read the plan reads its
 * locks; the owner and editors (a project professional reads as an editor) add one; the owner stops
 * any lock and an editor only one they added. A commenter or viewer gets 404, as for any write they
 * cannot make. Changes lock the plan row, so they are serialised with saves. Audit rows carry the
 * plan, lock id and kind only (a label or quote may hold the person's own words).
 */
interface LockRow {
  lock: unknown;
  created_by: string | null;
  created_by_name_snapshot: string | null;
  author_name: string | null;
  created_at: string | Date;
}

const iso = (v: string | Date) => new Date(v).toISOString();
const json = (v: unknown) => (typeof v === 'string' ? (JSON.parse(v) as unknown) : v);

@Injectable()
export class PlanLocksService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private async rows(tx: Runner, planId: string): Promise<LockRow[]> {
    return (await tx.execute(sql`
      SELECT l.lock, l.created_by, l.created_by_name_snapshot, u.name AS author_name, l.created_at
        FROM plan_locks l LEFT JOIN users u ON u.id = l.created_by
       WHERE l.plan_id = ${planId} AND l.removed_at IS NULL
       ORDER BY l.created_at, l.id`)) as unknown as LockRow[];
  }

  private view(r: LockRow, me: string, owner: boolean): PlanLockView {
    const first = (n: string | null) => n?.trim().split(/\s+/)[0] || null;
    return {
      lock: json(r.lock) as Lock,
      added_by:
        r.created_by === me
          ? 'You'
          : r.created_by === null
            ? 'Former member'
            : (first(r.author_name) ?? first(r.created_by_name_snapshot) ?? 'Another person'),
      can_remove: owner || (r.created_by !== null && r.created_by === me),
      added_at: iso(r.created_at),
    };
  }

  async list(actor: UserActor, planId: string): Promise<PlanLockList> {
    const me = actor.userId;
    return this.db.transaction(async (tx) => {
      const { role } = await planAccess(tx, me, planId, 'read');
      const rows = await this.rows(tx, planId);
      return { items: rows.map((r) => this.view(r, me, role === 'owner')) };
    });
  }

  async add(actor: UserActor, planId: string, lock: Lock): Promise<PlanLockView> {
    const me = actor.userId;
    return this.db.transaction(async (tx) => {
      const { plan, role } = await planAccess(tx, me, planId, 'write', true);
      const current = await this.rows(tx, planId);
      if (current.length >= LOCKS_MAX)
        throw new ApiError('VALIDATION_FAILED', { reason: 'too_many_locks', limit: LOCKS_MAX });
      if (current.some((r) => (json(r.lock) as Lock).id === lock.id))
        throw new ApiError('PLAN_LOCK_EXISTS');
      if (lock.room_id) {
        const scene = readStoredPlan(planId, plan.scene);
        if (!scene.rooms.some((r) => r.id === lock.room_id))
          throw new ApiError('VALIDATION_FAILED', { reason: 'room_not_in_plan' });
      }
      const [made] = (await tx.execute(sql`
        INSERT INTO plan_locks (plan_id, lock_id, lock, created_by, created_by_name_snapshot)
        VALUES (${planId}, ${lock.id}, ${JSON.stringify(lock)}::jsonb, ${me},
                (SELECT left(nullif(btrim(name), ''), 120) FROM users WHERE id = ${me}))
        RETURNING lock, created_by, created_by_name_snapshot, NULL::text AS author_name, created_at`)) as unknown as LockRow[];
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'plan.lock_added',
        entityType: 'home_plan',
        entityId: planId,
        after: { lock_id: lock.id, kind: lock.kind },
      });
      return this.view(made!, me, role === 'owner');
    });
  }

  async remove(actor: UserActor, planId: string, lockId: string): Promise<void> {
    const me = actor.userId;
    await this.db.transaction(async (tx) => {
      const { role } = await planAccess(tx, me, planId, 'write', true);
      const [row] = (await tx.execute(sql`
        SELECT id, created_by, lock->>'kind' AS kind FROM plan_locks
         WHERE plan_id = ${planId} AND lock_id = ${lockId} AND removed_at IS NULL`)) as unknown as {
        id: string;
        created_by: string | null;
        kind: string;
      }[];
      if (!row) throw new ApiError('NOT_FOUND');
      if (role !== 'owner' && row.created_by !== me) throw new ApiError('PLAN_LOCK_NOT_ALLOWED');
      await tx.execute(sql`
        UPDATE plan_locks SET removed_by = ${me}, removed_at = now() WHERE id = ${row.id}`);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'plan.lock_removed',
        entityType: 'home_plan',
        entityId: planId,
        after: { lock_id: lockId, kind: row.kind },
      });
    });
  }
}
