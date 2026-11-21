import { Inject, Injectable } from '@nestjs/common';
import type {
  AdminCatalogueMaker,
  AdminCatalogueMakerList,
  AdminCatalogueSource,
  AdminCatalogueSourceList,
  AdminCatalogueSupplier,
  AdminCatalogueSupplierList,
  CataloguePermission,
  CatalogueSourceKind,
  CreateCatalogueMaker,
  CreateCatalogueSource,
  CreateCatalogueSupplier,
  RecordCataloguePermission,
  UpdateCatalogueMaker,
  UpdateCatalogueSource,
  UpdateCatalogueSupplier,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql, type SQL } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { NEVER_LIST_NAME } from '../library/library-shared';
import { TODAY_IN_INDIA, sourcePermitted } from './catalogue-rules';
import { DEMO_MAKER } from './catalogue-import.service';

type Instant = string | Date;
const iso = (v: Instant) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');
const isoOrNull = (v: Instant | null) => (v === null ? null : iso(v));
const day = (v: Instant) => (typeof v === 'string' ? v.slice(0, 10) : v.toISOString().slice(0, 10));
const dayOrNull = (v: Instant | null) => (v === null ? null : day(v));

interface SupplierRow {
  id: string;
  slug: string;
  name: string;
  legal_name: string | null;
  city: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  status: AdminCatalogueSupplier['status'];
  verified_at: Instant | null;
  notes: string | null;
  source_count: number;
  product_count: number;
  created_at: Instant;
  member_count: number;
  profile_waiting: boolean;
  public_url: string | null;
}

interface SourceRow {
  id: string;
  kind: CatalogueSourceKind;
  name: string;
  supplier_id: string | null;
  supplier_name: string | null;
  maker_id: string | null;
  maker_name: string | null;
  status: AdminCatalogueSource['status'];
  notes: string | null;
  fetch_base_url: string | null;
  fetch_per_hour: number;
  permission_on_file: boolean;
  product_count: number;
  created_at: Instant;
}

interface PermissionRow {
  id: string;
  source_id: string;
  granted_by_name: string;
  granted_by_role: string | null;
  granted_on: Instant;
  evidence_ref: string;
  evidence_file_id: string | null;
  allow_display: boolean;
  allow_download: boolean;
  allow_transform: boolean;
  allow_commercial: boolean;
  allow_ai_training: boolean;
  allow_server_fetch: boolean;
  attribution_text: string | null;
  expires_on: Instant | null;
  removal_terms: string | null;
  created_at: Instant;
  revoked_at: Instant | null;
  revoked_reason: string | null;
  started: boolean;
  ended: boolean;
}

/** Only the fields a staff member sent, as `column = value` pairs. */
function setList(body: Record<string, unknown>, columns: readonly string[]): SQL[] {
  return columns
    .filter((c) => Object.prototype.hasOwnProperty.call(body, c))
    .map((c) => sql`${sql.identifier(c)} = ${body[c] as string | null}`);
}

/**
 * EC-004 (D-EC-05, D-EC-06): brands, supplier organisations, sources and their written-permission
 * records. Staff only; every write takes the staff reason and writes one audit row. Contact
 * details stay in the console; no member route reads them (`tatva_app` has no column grant).
 */
@Injectable()
export class CatalogueSupplyService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private async slugTaken(tx: Tx, table: 'catalogue_makers' | 'catalogue_suppliers', slug: string) {
    const rows = (await tx.execute(
      sql`SELECT 1 FROM ${sql.identifier(table)} WHERE slug = ${slug}`,
    )) as unknown as unknown[];
    if (rows.length) throw new ApiError('CATALOGUE_SLUG_TAKEN', { slug });
  }

  // Brands ---------------------------------------------------------------------------------------

  async makers(): Promise<AdminCatalogueMakerList> {
    const rows = (await this.db.execute(sql`
      SELECT m.id, m.slug, m.name, m.status,
             (SELECT count(*)::int FROM catalogue_products p WHERE p.maker_id = m.id) AS product_count
        FROM catalogue_makers m
       ORDER BY (m.slug = ${DEMO_MAKER}), lower(m.name)
       LIMIT 500`)) as unknown as Omit<AdminCatalogueMaker, 'demo'>[];
    return { data: rows.map((r) => ({ ...r, demo: r.slug === DEMO_MAKER })) };
  }

  private async maker(tx: Tx, id: string): Promise<AdminCatalogueMaker> {
    const [r] = (await tx.execute(sql`
      SELECT m.id, m.slug, m.name, m.status,
             (SELECT count(*)::int FROM catalogue_products p WHERE p.maker_id = m.id) AS product_count
        FROM catalogue_makers m WHERE m.id = ${id}`)) as unknown as Omit<
      AdminCatalogueMaker,
      'demo'
    >[];
    if (!r) throw new ApiError('NOT_FOUND');
    return { ...r, demo: r.slug === DEMO_MAKER };
  }

  async createMaker(
    staff: StaffActor,
    body: CreateCatalogueMaker,
    reason: string,
  ): Promise<AdminCatalogueMaker> {
    return this.db.transaction(async (tx) => {
      await this.slugTaken(tx, 'catalogue_makers', body.slug);
      const [row] = (await tx.execute(sql`
        INSERT INTO catalogue_makers (slug, name) VALUES (${body.slug}, ${body.name})
        RETURNING id`)) as unknown as { id: string }[];
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'catalogue.maker_create',
        entityType: 'catalogue_maker',
        entityId: row!.id,
        after: { slug: body.slug, name: body.name },
      });
      return this.maker(tx, row!.id);
    });
  }

  async updateMaker(
    staff: StaffActor,
    id: string,
    body: UpdateCatalogueMaker,
    reason: string,
  ): Promise<AdminCatalogueMaker> {
    return this.db.transaction(async (tx) => {
      const before = await this.maker(tx, id);
      if (before.demo) throw new ApiError('INVALID_STATE', { reason: 'demo_maker' });
      await tx.execute(
        sql`UPDATE catalogue_makers SET ${sql.join(
          setList(body, ['name', 'status']),
          sql`, `,
        )} WHERE id = ${id}`,
      );
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'catalogue.maker_update',
        entityType: 'catalogue_maker',
        entityId: id,
        before: { name: before.name, status: before.status },
        after: body,
      });
      return this.maker(tx, id);
    });
  }

  // Suppliers ------------------------------------------------------------------------------------

  private supplierSelect(where: SQL): SQL {
    return sql`
      SELECT su.id, su.slug, su.name, su.legal_name, su.city, su.contact_name, su.contact_phone,
             su.contact_email, su.status, su.verified_at, su.notes, su.created_at,
             (SELECT count(*)::int FROM catalogue_sources s WHERE s.supplier_id = su.id) AS source_count,
             (SELECT count(*)::int FROM catalogue_products p WHERE p.supplier_id = su.id) AS product_count,
             (SELECT count(*)::int FROM catalogue_supplier_members sm
               WHERE sm.supplier_id = su.id AND sm.status <> 'removed') AS member_count,
             su.profile_draft IS NOT NULL AS profile_waiting, su.public_url
        FROM catalogue_suppliers su WHERE ${where}`;
  }

  private supplierOut(r: SupplierRow): AdminCatalogueSupplier {
    return {
      ...r,
      verified_at: isoOrNull(r.verified_at),
      created_at: iso(r.created_at),
    };
  }

  async suppliers(): Promise<AdminCatalogueSupplierList> {
    const rows = (await this.db.execute(
      sql`${this.supplierSelect(sql`TRUE`)} ORDER BY (su.status = 'onboarding') DESC, lower(su.name) LIMIT 500`,
    )) as unknown as SupplierRow[];
    return { data: rows.map((r) => this.supplierOut(r)) };
  }

  private async supplier(tx: Tx, id: string): Promise<AdminCatalogueSupplier> {
    const [r] = (await tx.execute(
      this.supplierSelect(sql`su.id = ${id}`),
    )) as unknown as SupplierRow[];
    if (!r) throw new ApiError('NOT_FOUND');
    return this.supplierOut(r);
  }

  async createSupplier(
    staff: StaffActor,
    body: CreateCatalogueSupplier,
    reason: string,
  ): Promise<AdminCatalogueSupplier> {
    return this.db.transaction(async (tx) => {
      await this.slugTaken(tx, 'catalogue_suppliers', body.slug);
      const [row] = (await tx.execute(sql`
        INSERT INTO catalogue_suppliers (slug, name, legal_name, city, contact_name, contact_phone,
                                         contact_email, notes, created_by_staff)
        VALUES (${body.slug}, ${body.name}, ${body.legal_name ?? null}, ${body.city ?? null},
                ${body.contact_name ?? null}, ${body.contact_phone ?? null},
                ${body.contact_email ?? null}, ${body.notes ?? null}, ${staff.staffId})
        RETURNING id`)) as unknown as { id: string }[];
      // The audit row names the supplier, never its contact details.
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'catalogue.supplier_create',
        entityType: 'catalogue_supplier',
        entityId: row!.id,
        after: { slug: body.slug, name: body.name, status: 'onboarding' },
      });
      return this.supplier(tx, row!.id);
    });
  }

  async updateSupplier(
    staff: StaffActor,
    id: string,
    body: UpdateCatalogueSupplier,
    reason: string,
  ): Promise<AdminCatalogueSupplier> {
    return this.db.transaction(async (tx) => {
      const before = await this.supplier(tx, id);
      const sets = setList(body, [
        'name',
        'legal_name',
        'city',
        'contact_name',
        'contact_phone',
        'contact_email',
        'notes',
        'status',
        'public_url',
      ]);
      // EC-017 (D-EC-1706): the supplier's own page is stamped with who set it and when.
      if (Object.prototype.hasOwnProperty.call(body, 'public_url'))
        sets.push(
          body.public_url
            ? sql`public_url_set_at = now(), public_url_set_by_staff = ${staff.staffId}`
            : sql`public_url_set_at = NULL, public_url_set_by_staff = NULL`,
        );
      // Listing a supplier is its verification: stamp who and when, once.
      const verifying = body.status === 'active' && before.verified_at === null;
      if (verifying) sets.push(sql`verified_at = now()`, sql`verified_by_staff = ${staff.staffId}`);
      await tx.execute(
        sql`UPDATE catalogue_suppliers SET ${sql.join(sets, sql`, `)} WHERE id = ${id}`,
      );
      const changed = Object.keys(body);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: verifying ? 'catalogue.supplier_verify' : 'catalogue.supplier_update',
        entityType: 'catalogue_supplier',
        entityId: id,
        before: { status: before.status },
        after: { status: body.status ?? before.status, fields: changed },
      });
      return this.supplier(tx, id);
    });
  }

  // Sources and permissions ----------------------------------------------------------------------

  private sourceSelect(where: SQL): SQL {
    return sql`
      SELECT s.id, s.kind, s.name, s.supplier_id, su.name AS supplier_name, s.maker_id,
             m.name AS maker_name, s.status, s.notes, s.fetch_base_url, s.fetch_per_hour,
             s.created_at,
             (s.status = 'active' AND ${sourcePermitted('s')}) AS permission_on_file,
             (SELECT count(*)::int FROM catalogue_products p WHERE p.source_id = s.id) AS product_count
        FROM catalogue_sources s
        LEFT JOIN catalogue_suppliers su ON su.id = s.supplier_id
        LEFT JOIN catalogue_makers m ON m.id = s.maker_id
       WHERE ${where}`;
  }

  private async permissionsOf(exec: Pick<Tx, 'execute'>, ids: string[]): Promise<PermissionRow[]> {
    if (ids.length === 0) return [];
    return (await exec.execute(sql`
      SELECT cp.*, cp.granted_on <= ${TODAY_IN_INDIA} AS started,
             (cp.expires_on IS NOT NULL AND cp.expires_on < ${TODAY_IN_INDIA}) AS ended
        FROM catalogue_source_permissions cp
       WHERE cp.source_id IN (${sql.join(
         ids.map((i) => sql`${i}::uuid`),
         sql`, `,
       )})
       ORDER BY cp.created_at DESC`)) as unknown as PermissionRow[];
  }

  private permissionOut(p: PermissionRow): CataloguePermission {
    return {
      id: p.id,
      granted_by_name: p.granted_by_name,
      granted_by_role: p.granted_by_role,
      granted_on: day(p.granted_on),
      evidence_ref: p.evidence_ref,
      evidence_file_id: p.evidence_file_id,
      allow_display: p.allow_display,
      allow_download: p.allow_download,
      allow_transform: p.allow_transform,
      allow_commercial: p.allow_commercial,
      allow_ai_training: p.allow_ai_training,
      allow_server_fetch: p.allow_server_fetch,
      attribution_text: p.attribution_text,
      expires_on: dayOrNull(p.expires_on),
      removal_terms: p.removal_terms,
      created_at: iso(p.created_at),
      revoked_at: isoOrNull(p.revoked_at),
      revoked_reason: p.revoked_reason,
      state: p.revoked_at
        ? 'revoked'
        : !p.started
          ? 'not_started'
          : p.ended
            ? 'expired'
            : 'current',
    };
  }

  private async sourcesOut(
    exec: Pick<Tx, 'execute'>,
    rows: SourceRow[],
  ): Promise<AdminCatalogueSource[]> {
    const perms = await this.permissionsOf(
      exec,
      rows.map((r) => r.id),
    );
    return rows.map((r) => ({
      ...r,
      permissions: perms
        .filter((p) => p.source_id === r.id)
        .slice(0, 50)
        .map((p) => this.permissionOut(p)),
      created_at: iso(r.created_at),
    }));
  }

  async sources(): Promise<AdminCatalogueSourceList> {
    const rows = (await this.db.execute(
      sql`${this.sourceSelect(sql`TRUE`)} ORDER BY (s.kind = 'tatva_own'), lower(s.name) LIMIT 500`,
    )) as unknown as SourceRow[];
    return { data: await this.sourcesOut(this.db, rows) };
  }

  async source(exec: Pick<Tx, 'execute'>, id: string): Promise<AdminCatalogueSource> {
    const rows = (await exec.execute(
      this.sourceSelect(sql`s.id = ${id}`),
    )) as unknown as SourceRow[];
    if (!rows[0]) throw new ApiError('NOT_FOUND');
    return (await this.sourcesOut(exec, rows))[0]!;
  }

  async createSource(
    staff: StaffActor,
    body: CreateCatalogueSource,
    reason: string,
  ): Promise<AdminCatalogueSource> {
    if (NEVER_LIST_NAME.test(body.name))
      throw new ApiError('VALIDATION_FAILED', { field: 'name', reason: 'never_list' });
    return this.db.transaction(async (tx) => {
      if (body.supplier_id) await this.supplier(tx, body.supplier_id);
      if (body.maker_id) await this.maker(tx, body.maker_id);
      const supplierKind = body.kind === 'supplier_sheet' || body.kind === 'supplier_entry';
      const [row] = (await tx.execute(sql`
        INSERT INTO catalogue_sources (kind, name, supplier_id, maker_id, notes, created_by_staff)
        VALUES (${body.kind}, ${body.name}, ${supplierKind ? body.supplier_id! : null},
                ${body.kind === 'maker_specification' ? body.maker_id! : null},
                ${body.notes ?? null}, ${staff.staffId})
        RETURNING id`)) as unknown as { id: string }[];
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'catalogue.source_create',
        entityType: 'catalogue_source',
        entityId: row!.id,
        after: { kind: body.kind, name: body.name },
      });
      return this.source(tx, row!.id);
    });
  }

  async updateSource(
    staff: StaffActor,
    id: string,
    body: UpdateCatalogueSource,
    reason: string,
  ): Promise<AdminCatalogueSource> {
    if (body.name && NEVER_LIST_NAME.test(body.name))
      throw new ApiError('VALIDATION_FAILED', { field: 'name', reason: 'never_list' });
    return this.db.transaction(async (tx) => {
      const before = await this.source(tx, id);
      await tx.execute(
        sql`UPDATE catalogue_sources SET ${sql.join(
          setList(body, ['name', 'status', 'notes', 'fetch_base_url', 'fetch_per_hour']),
          sql`, `,
        )} WHERE id = ${id}`,
      );
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'catalogue.source_update',
        entityType: 'catalogue_source',
        entityId: id,
        before: {
          name: before.name,
          status: before.status,
          fetch_base_url: before.fetch_base_url,
          fetch_per_hour: before.fetch_per_hour,
        },
        after: body,
      });
      return this.source(tx, id);
    });
  }

  async recordPermission(
    staff: StaffActor,
    sourceId: string,
    body: RecordCataloguePermission,
    reason: string,
  ): Promise<AdminCatalogueSource> {
    return this.db.transaction(async (tx) => {
      const src = await this.source(tx, sourceId);
      if (src.kind === 'tatva_own')
        throw new ApiError('INVALID_STATE', { reason: 'tatva_own_needs_none' });
      const [future] = (await tx.execute(
        sql`SELECT ${body.granted_on}::date > ${TODAY_IN_INDIA} AS future`,
      )) as unknown as { future: boolean }[];
      if (future!.future)
        throw new ApiError('VALIDATION_FAILED', { field: 'granted_on', reason: 'future' });
      if (body.evidence_file_id) {
        const files = (await tx.execute(
          sql`SELECT 1 FROM files WHERE id = ${body.evidence_file_id} AND deleted_at IS NULL`,
        )) as unknown as unknown[];
        if (!files.length) throw new ApiError('NOT_FOUND');
      }
      const [row] = (await tx.execute(sql`
        INSERT INTO catalogue_source_permissions (source_id, granted_by_name, granted_by_role,
          granted_on, evidence_ref, evidence_file_id, allow_display, allow_download, allow_transform,
          allow_commercial, allow_ai_training, allow_server_fetch, attribution_text, expires_on,
          removal_terms, recorded_by_staff)
        VALUES (${sourceId}, ${body.granted_by_name}, ${body.granted_by_role ?? null},
                ${body.granted_on}, ${body.evidence_ref}, ${body.evidence_file_id ?? null},
                ${body.allow_display}, ${body.allow_download}, ${body.allow_transform},
                ${body.allow_commercial}, ${body.allow_ai_training}, ${body.allow_server_fetch},
                ${body.attribution_text ?? null},
                ${body.expires_on ?? null}, ${body.removal_terms ?? null}, ${staff.staffId})
        RETURNING id`)) as unknown as { id: string }[];
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'catalogue.permission_record',
        entityType: 'catalogue_source_permission',
        entityId: row!.id,
        after: {
          source_id: sourceId,
          granted_on: body.granted_on,
          expires_on: body.expires_on ?? null,
          allow_display: body.allow_display,
          allow_download: body.allow_download,
          allow_transform: body.allow_transform,
          allow_commercial: body.allow_commercial,
          allow_ai_training: body.allow_ai_training,
          allow_server_fetch: body.allow_server_fetch,
        },
      });
      return this.source(tx, sourceId);
    });
  }

  /**
   * Revokes a permission. Products of the source stop showing to members at once when no other
   * current permission remains (the read rule checks the record, not a copied flag).
   */
  async revokePermission(
    staff: StaffActor,
    id: string,
    reason: string,
  ): Promise<AdminCatalogueSource> {
    return this.db.transaction(async (tx) => {
      const [row] = (await tx.execute(sql`
        SELECT source_id, revoked_at FROM catalogue_source_permissions WHERE id = ${id}
           FOR UPDATE`)) as unknown as { source_id: string; revoked_at: Instant | null }[];
      if (!row) throw new ApiError('NOT_FOUND');
      if (row.revoked_at) throw new ApiError('INVALID_STATE', { reason: 'revoked' });
      await tx.execute(sql`
        UPDATE catalogue_source_permissions
           SET revoked_at = now(), revoked_by_staff = ${staff.staffId},
               revoked_reason = ${reason.length >= 3 ? reason.slice(0, 500) : 'Revoked by staff'}
         WHERE id = ${id}`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'catalogue.permission_revoke',
        entityType: 'catalogue_source_permission',
        entityId: id,
        before: { revoked: false },
        after: { revoked: true },
      });
      return this.source(tx, row.source_id);
    });
  }
}
