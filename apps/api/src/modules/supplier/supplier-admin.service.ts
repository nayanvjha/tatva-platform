import { Inject, Injectable } from '@nestjs/common';
import {
  SupplierProfileFields,
  type AddSupplierMember,
  type AdminSupplierMember,
  type AdminSupplierMemberList,
  type AdminSupplierProfile,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql, type SQL } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { PROFILE_SELECT, profileOut, type ProfileRow } from './supplier-portal.service';

type Instant = string | Date;
const iso = (v: Instant) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');
const isoOrNull = (v: Instant | null) => (v === null ? null : iso(v));

interface MemberRow {
  id: string;
  supplier_id: string;
  phone: string | null;
  name: string | null;
  role: AdminSupplierMember['role'];
  status: AdminSupplierMember['status'];
  linked_at: Instant | null;
  removed_at: Instant | null;
  removed_reason: string | null;
  created_at: Instant;
}

/**
 * EC-017 console (EC-A-06 members and profile; D-EC-1702, D-EC-1705). Staff add a member by phone
 * number and remove one with a reason; staff publish or send back a profile change the supplier
 * proposed. Every write takes the staff reason and writes one audit row, which never carries a
 * phone number.
 */
@Injectable()
export class SupplierAdminService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private memberSelect(where: SQL): SQL {
    return sql`
      SELECT m.id, m.supplier_id, m.phone, u.name, m.role, m.status, m.linked_at, m.removed_at,
             m.removed_reason, m.created_at
        FROM catalogue_supplier_members m LEFT JOIN users u ON u.id = m.user_id
       WHERE ${where}`;
  }

  private memberOut(r: MemberRow): AdminSupplierMember {
    return {
      ...r,
      linked_at: isoOrNull(r.linked_at),
      removed_at: isoOrNull(r.removed_at),
      created_at: iso(r.created_at),
    };
  }

  private async member(exec: Pick<Tx, 'execute'>, id: string): Promise<AdminSupplierMember> {
    const [r] = (await exec.execute(
      this.memberSelect(sql`m.id = ${id}`),
    )) as unknown as MemberRow[];
    if (!r) throw new ApiError('NOT_FOUND');
    return this.memberOut(r);
  }

  private async supplierStatus(exec: Pick<Tx, 'execute'>, id: string): Promise<string> {
    const [s] = (await exec.execute(sql`
      SELECT status FROM catalogue_suppliers WHERE id = ${id}`)) as unknown as { status: string }[];
    if (!s) throw new ApiError('NOT_FOUND');
    return s.status;
  }

  async members(supplierId: string): Promise<AdminSupplierMemberList> {
    await this.supplierStatus(this.db, supplierId);
    const rows = (await this.db.execute(
      sql`${this.memberSelect(sql`m.supplier_id = ${supplierId}`)}
          ORDER BY (m.status = 'removed'), (m.role = 'owner') DESC, m.created_at, m.id LIMIT 200`,
    )) as unknown as MemberRow[];
    return { data: rows.map((r) => this.memberOut(r)) };
  }

  async addMember(
    staff: StaffActor,
    supplierId: string,
    body: AddSupplierMember,
    reason: string,
  ): Promise<AdminSupplierMember> {
    return this.db.transaction(async (tx) => {
      const status = await this.supplierStatus(tx, supplierId);
      if (status === 'ended') throw new ApiError('INVALID_STATE', { reason: 'supplier_ended' });
      const [taken] = (await tx.execute(sql`
        SELECT id FROM catalogue_supplier_members
         WHERE phone = ${body.phone} AND status <> 'removed'`)) as unknown as { id: string }[];
      if (taken) throw new ApiError('SUPPLIER_MEMBER_TAKEN');
      const [row] = (await tx.execute(sql`
        INSERT INTO catalogue_supplier_members (supplier_id, phone, role, added_by_staff)
        VALUES (${supplierId}, ${body.phone}, ${body.role}, ${staff.staffId})
        RETURNING id`)) as unknown as { id: string }[];
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'supplier.member_add',
        entityType: 'catalogue_supplier_member',
        entityId: row!.id,
        after: { supplier_id: supplierId, role: body.role, status: 'invited' },
      });
      return this.member(tx, row!.id);
    });
  }

  /** Removal is immediate: the supplier area checks membership on every request. */
  async removeMember(
    staff: StaffActor,
    memberId: string,
    removedReason: string,
    reason: string,
  ): Promise<AdminSupplierMember> {
    return this.db.transaction(async (tx) => {
      const before = await this.member(tx, memberId);
      if (before.status === 'removed') throw new ApiError('INVALID_STATE', { reason: 'removed' });
      await tx.execute(sql`
        UPDATE catalogue_supplier_members
           SET status = 'removed', removed_at = now(), removed_by_staff = ${staff.staffId},
               removed_reason = ${removedReason}, phone = NULL
         WHERE id = ${memberId}`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'supplier.member_remove',
        entityType: 'catalogue_supplier_member',
        entityId: memberId,
        before: { status: before.status },
        after: { status: 'removed', supplier_id: before.supplier_id },
      });
      return this.member(tx, memberId);
    });
  }

  private async profileRow(exec: Pick<Tx, 'execute'>, id: string): Promise<ProfileRow> {
    const [r] = (await exec.execute(
      sql`${PROFILE_SELECT} WHERE su.id = ${id}`,
    )) as unknown as ProfileRow[];
    if (!r) throw new ApiError('NOT_FOUND');
    return r;
  }

  private adminProfileOut(r: ProfileRow): AdminSupplierProfile {
    return { ...profileOut(r), waiting_by: r.profile_draft === null ? null : r.draft_by_name };
  }

  async profile(id: string): Promise<AdminSupplierProfile> {
    return this.adminProfileOut(await this.profileRow(this.db, id));
  }

  /** Publishes the waiting change exactly as the supplier proposed it (spec 12.10 rule 2). */
  async publishProfile(
    staff: StaffActor,
    id: string,
    reason: string,
  ): Promise<AdminSupplierProfile> {
    return this.db.transaction(async (tx) => {
      const before = await this.profileRow(tx, id);
      const draft = SupplierProfileFields.safeParse(before.profile_draft);
      if (!draft.success) throw new ApiError('INVALID_STATE', { reason: 'nothing_waiting' });
      await tx.execute(sql`
        UPDATE catalogue_suppliers
           SET about = ${draft.data.about}, service_areas = ${sqlTextArray(draft.data.service_areas)},
               delivery_notes = ${draft.data.delivery_notes}, profile_draft = NULL,
               profile_draft_at = NULL, profile_draft_by = NULL, profile_note = NULL,
               profile_published_at = now()
         WHERE id = ${id}`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'supplier.profile_publish',
        entityType: 'catalogue_supplier',
        entityId: id,
        after: { service_areas: draft.data.service_areas.length },
      });
      return this.adminProfileOut(await this.profileRow(tx, id));
    });
  }

  /** Sends the waiting change back with a note the supplier reads; nothing is published. */
  async sendBackProfile(
    staff: StaffActor,
    id: string,
    note: string,
    reason: string,
  ): Promise<AdminSupplierProfile> {
    return this.db.transaction(async (tx) => {
      const before = await this.profileRow(tx, id);
      if (before.profile_draft === null)
        throw new ApiError('INVALID_STATE', { reason: 'nothing_waiting' });
      await tx.execute(sql`
        UPDATE catalogue_suppliers
           SET profile_draft = NULL, profile_draft_at = NULL, profile_draft_by = NULL,
               profile_note = ${note}
         WHERE id = ${id}`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'supplier.profile_send_back',
        entityType: 'catalogue_supplier',
        entityId: id,
        after: { note_length: note.length },
      });
      return this.adminProfileOut(await this.profileRow(tx, id));
    });
  }
}

/** A text[] literal for a short list of city slugs (already checked by the contract). */
function sqlTextArray(values: readonly string[]): SQL {
  if (values.length === 0) return sql`'{}'::text[]`;
  return sql`ARRAY[${sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  )}]::text[]`;
}
