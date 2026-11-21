import { Inject, Injectable } from '@nestjs/common';
import type { SupplierMemberRole } from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { FeatureFlagsService } from '../settings/feature-flags.service';

/** The signed-in supplier member, resolved from the session on every supplier route. */
export interface SupplierContext {
  memberId: string;
  supplierId: string;
  userId: string;
  role: SupplierMemberRole;
}

interface MemberRow {
  id: string;
  supplier_id: string;
  user_id: string | null;
  role: SupplierMemberRole;
  status: 'invited' | 'active';
}

/**
 * EC-017 (D-EC-1702, D-EC-1703): who a signed-in account is in the supplier area. Membership is read
 * from the database on every request, so a removal or an ended supplier takes effect at once. The
 * first time a number staff added signs in, the membership is linked to that account (one audit row).
 * Everything answers 404 while `supplier_onboarding` is off.
 */
@Injectable()
export class SupplierAccessService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly flags: FeatureFlagsService,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  async assertOn(): Promise<void> {
    await this.flags.assertOn('supplier_onboarding');
  }

  async resolve(actor: UserActor): Promise<SupplierContext> {
    await this.assertOn();
    const rows = (await this.db.execute(sql`
      SELECT m.id, m.supplier_id, m.user_id, m.role, m.status
        FROM catalogue_supplier_members m
        JOIN catalogue_suppliers su ON su.id = m.supplier_id
       WHERE m.status <> 'removed' AND su.status <> 'ended'
         AND (m.user_id = ${actor.userId}
              OR (m.user_id IS NULL AND m.phone = (SELECT phone FROM users WHERE id = ${actor.userId})))
       ORDER BY (m.user_id IS NOT NULL) DESC
       LIMIT 1`)) as unknown as MemberRow[];
    const m = rows[0];
    if (!m) throw new ApiError('SUPPLIER_NOT_MEMBER');
    if (m.user_id === null) await this.link(m.id, actor.userId, m.supplier_id);
    return { memberId: m.id, supplierId: m.supplier_id, userId: actor.userId, role: m.role };
  }

  private async link(memberId: string, userId: string, supplierId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const linked = (await tx.execute(sql`
        UPDATE catalogue_supplier_members
           SET user_id = ${userId}, status = 'active', linked_at = now()
         WHERE id = ${memberId} AND user_id IS NULL AND status = 'invited'
        RETURNING id`)) as unknown as { id: string }[];
      if (linked.length === 0) return;
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: userId },
        action: 'supplier.member_link',
        entityType: 'catalogue_supplier_member',
        entityId: memberId,
        after: { supplier_id: supplierId, status: 'active' },
      });
    });
  }
}
