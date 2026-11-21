import { Inject, Injectable } from '@nestjs/common';
import {
  SupplierProfileFields,
  type ProposeSupplierProfile,
  type SupplierHome,
  type SupplierMe,
  type SupplierOrganisation,
  type SupplierProductList,
  type SupplierProfile,
  type SupplierSourceList,
  type SupplierTeam,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { sourcePermitted } from '../catalogue/catalogue-rules';
import { CatalogueIngestService } from '../catalogue/catalogue-ingest.service';
import type { SupplierContext } from './supplier-access.service';
import { SupplierEnquiriesService } from './supplier-enquiries.service';

type Instant = string | Date;
const iso = (v: Instant) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');
const isoOrNull = (v: Instant | null) => (v === null ? null : iso(v));
const day = (v: Instant) => (typeof v === 'string' ? v.slice(0, 10) : v.toISOString().slice(0, 10));

export interface ProfileRow {
  id: string;
  slug: string;
  name: string;
  city: string | null;
  status: SupplierOrganisation['status'];
  verified_at: Instant | null;
  about: string | null;
  service_areas: string[];
  delivery_notes: string | null;
  public_url: string | null;
  profile_draft: unknown;
  profile_draft_at: Instant | null;
  profile_note: string | null;
  profile_published_at: Instant | null;
  draft_by_name: string | null;
}

export const PROFILE_SELECT = sql`
  SELECT su.id, su.slug, su.name, su.city, su.status, su.verified_at, su.about, su.service_areas,
         su.delivery_notes, su.public_url, su.profile_draft, su.profile_draft_at, su.profile_note,
         su.profile_published_at, du.name AS draft_by_name
    FROM catalogue_suppliers su LEFT JOIN users du ON du.id = su.profile_draft_by`;

export function organisationOut(r: ProfileRow): SupplierOrganisation {
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    city: r.city,
    status: r.status,
    verified_on: r.verified_at ? day(r.verified_at) : null,
  };
}

export function profileOut(r: ProfileRow): SupplierProfile {
  const draft = SupplierProfileFields.safeParse(r.profile_draft);
  return {
    organisation: organisationOut(r),
    published: {
      about: r.about,
      service_areas: r.service_areas,
      delivery_notes: r.delivery_notes,
    },
    published_at: isoOrNull(r.profile_published_at),
    waiting: draft.success ? draft.data : null,
    waiting_since: isoOrNull(r.profile_draft_at),
    staff_note: r.profile_note,
    public_url: r.public_url,
  };
}

/**
 * EC-017 supplier area (EC-SU-01, 02, 05, 08; D-EC-1703 to D-EC-1705, D-EC-1709). Every read and
 * write is limited to the signed-in member's organisation (`SupplierContext`, resolved per request).
 * The supplier proposes profile changes; staff publish them. Products are read only here: they
 * reach the catalogue through an upload and staff review. Counts come from stored records only.
 */
@Injectable()
export class SupplierPortalService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly ingest: CatalogueIngestService,
    private readonly enquiries: SupplierEnquiriesService,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private async profileRow(exec: Pick<Tx, 'execute'>, supplierId: string): Promise<ProfileRow> {
    const [r] = (await exec.execute(
      sql`${PROFILE_SELECT} WHERE su.id = ${supplierId}`,
    )) as unknown as ProfileRow[];
    if (!r) throw new ApiError('NOT_FOUND');
    return r;
  }

  async me(ctx: SupplierContext): Promise<SupplierMe> {
    const r = await this.profileRow(this.db, ctx.supplierId);
    return { member_id: ctx.memberId, role: ctx.role, organisation: organisationOut(r) };
  }

  async home(ctx: SupplierContext): Promise<SupplierHome> {
    const r = await this.profileRow(this.db, ctx.supplierId);
    const [counts] = (await this.db.execute(sql`
      SELECT count(*) FILTER (WHERE review_state = 'in_review')::int AS in_review,
             count(*) FILTER (WHERE review_state = 'approved')::int AS approved,
             count(*) FILTER (WHERE review_state = 'rejected')::int AS rejected
        FROM catalogue_products
       WHERE supplier_id = ${ctx.supplierId} AND status = 'active'
         AND merged_into_id IS NULL`)) as unknown as {
      in_review: number;
      approved: number;
      rejected: number;
    }[];
    const [imports, enq, sources] = await Promise.all([
      this.ingest.supplierImportCounts(ctx.supplierId),
      this.enquiries.supplierCounts(ctx),
      this.sources(ctx),
    ]);
    return {
      organisation: organisationOut(r),
      products: counts ?? { in_review: 0, approved: 0, rejected: 0 },
      imports_with_problems: imports.with_problems,
      imports_running: imports.running,
      enquiries_waiting: enq.waiting,
      enquiries_total: enq.total,
      profile_waiting: r.profile_draft !== null,
      can_upload: r.status !== 'paused' && sources.data.some((s) => s.permitted),
      usage_counts: 'not_counted_yet',
    };
  }

  async profile(ctx: SupplierContext): Promise<SupplierProfile> {
    return profileOut(await this.profileRow(this.db, ctx.supplierId));
  }

  /** Proposes a profile change; it replaces any change still waiting and clears staff's note. */
  async propose(ctx: SupplierContext, body: ProposeSupplierProfile): Promise<SupplierProfile> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`
        UPDATE catalogue_suppliers
           SET profile_draft = ${JSON.stringify(body)}::jsonb, profile_draft_at = now(),
               profile_draft_by = ${ctx.userId}, profile_note = NULL
         WHERE id = ${ctx.supplierId}`);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: ctx.userId },
        action: 'supplier.profile_propose',
        entityType: 'catalogue_supplier',
        entityId: ctx.supplierId,
        after: { fields: Object.keys(body), service_areas: body.service_areas.length },
      });
      return profileOut(await this.profileRow(tx, ctx.supplierId));
    });
  }

  async products(ctx: SupplierContext): Promise<SupplierProductList> {
    const rows = (await this.db.execute(sql`
      SELECT p.id, p.name, m.name AS brand, p.category, p.review_state, p.review_note, p.updated_at,
             (SELECT count(*)::int FROM catalogue_variants v
               WHERE v.product_id = p.id AND v.status = 'active') AS sizes,
             (SELECT count(*)::int FROM catalogue_product_images i WHERE i.product_id = p.id) AS images
        FROM catalogue_products p JOIN catalogue_makers m ON m.id = p.maker_id
       WHERE p.supplier_id = ${ctx.supplierId} AND p.status = 'active' AND p.merged_into_id IS NULL
       ORDER BY (p.review_state = 'rejected') DESC, (p.review_state = 'in_review') DESC,
                lower(p.name), p.id
       LIMIT 500`)) as unknown as (Omit<SupplierProductList['data'][number], 'updated_at'> & {
      updated_at: Instant;
    })[];
    return { data: rows.map((r) => ({ ...r, updated_at: iso(r.updated_at) })) };
  }

  async sources(ctx: SupplierContext): Promise<SupplierSourceList> {
    const rows = (await this.db.execute(sql`
      SELECT s.id, s.name, s.kind, (s.status = 'active' AND ${sourcePermitted('s')}) AS permitted
        FROM catalogue_sources s
       WHERE s.supplier_id = ${ctx.supplierId} AND s.kind IN ('supplier_sheet', 'supplier_entry')
       ORDER BY lower(s.name), s.id LIMIT 50`)) as unknown as SupplierSourceList['data'];
    return { data: rows };
  }

  async team(ctx: SupplierContext): Promise<SupplierTeam> {
    const rows = (await this.db.execute(sql`
      SELECT m.id, u.name, right(coalesce(m.phone, u.phone, '0000'), 4) AS phone_last4, m.role,
             m.status, (m.id = ${ctx.memberId}) AS you
        FROM catalogue_supplier_members m LEFT JOIN users u ON u.id = m.user_id
       WHERE m.supplier_id = ${ctx.supplierId} AND m.status <> 'removed'
       ORDER BY (m.role = 'owner') DESC, m.created_at, m.id LIMIT 50`)) as unknown as SupplierTeam['data'];
    return { data: rows };
  }
}
