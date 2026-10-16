import { Inject, Injectable } from '@nestjs/common';
import type {
  AdminCategory,
  AdminCategoriesQuery,
  AdminLocality,
  AdminLocationsQuery,
  AdminService,
  AdminServicesQuery,
  CreateCategory,
  CreateLocality,
  CreateService,
  UpdateCategory,
  UpdateLocality,
  UpdateService,
} from '@tatva/contracts';
import { type DbHandle, schema } from '@tatva/db';
import { and, asc, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';

type CategoryRow = typeof schema.categories.$inferSelect;
type ServiceRow = typeof schema.services.$inferSelect;
type LocalityRow = typeof schema.localities.$inferSelect;
type Runner = DbHandle['db'] | Tx;

const UNIQUE_VIOLATION = '23505';
const DESCRIPTIVE = new Set(['name', 'description', 'sort_order', 'requires_registration']);

function pgCode(err: unknown): string | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 3 && current; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/**
 * ADM-14 and ADM-15 (08 §4.8, 12 §6.1 rows 19 to 23): categories, services and localities as data.
 * Every write carries the staff reason into `audit_log`. Ops propose (drafts, inactive services);
 * a super admin publishes, deactivates and manages areas.
 */
@Injectable()
export class AdminTaxonomyService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly audit: AuditService,
  ) {}

  // Categories ---------------------------------------------------------------------------------

  async listCategories(staff: StaffActor, query: AdminCategoriesQuery): Promise<AdminCategory[]> {
    const rows = await this.db.db
      .select()
      .from(schema.categories)
      .where(query.status ? eq(schema.categories.status, query.status) : undefined)
      .orderBy(asc(schema.categories.sortOrder), asc(schema.categories.name));
    const counts = await this.categoryCounts();
    return rows.map((r) => this.toAdminCategory(r, staff, counts.get(r.id)));
  }

  async createCategory(
    staff: StaffActor,
    body: CreateCategory,
    reason: string,
  ): Promise<AdminCategory> {
    if (body.target_count !== undefined && staff.role !== 'super_admin') {
      throw new ApiError('STAFF_ROLE_REQUIRED', { field: 'target_count' });
    }
    return this.uniqueSlug(() =>
      this.db.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(schema.categories)
          .values({
            slug: body.slug,
            name: body.name,
            description: body.description ?? null,
            sortOrder: body.sort_order ?? 0,
            requiresRegistration: body.requires_registration ?? null,
            targetCount: body.target_count ?? null,
            status: 'draft',
          })
          .returning();
        await this.audit.write(tx, {
          actor: { actorType: 'staff', actorId: staff.staffId, reason },
          action: 'category.create',
          entityType: 'category',
          entityId: row!.id,
          after: { slug: row!.slug, name: row!.name, status: 'draft' },
        });
        return this.toAdminCategory(row!, staff, undefined);
      }),
    );
  }

  async updateCategory(
    staff: StaffActor,
    id: string,
    body: UpdateCategory,
    reason: string,
  ): Promise<AdminCategory> {
    return this.db.db.transaction(async (tx) => {
      const current = await this.category(id, tx);
      await this.assertUnchanged(current, body.if_updated_at, tx);
      const fields = Object.keys(body).filter((f) => f !== 'if_updated_at');
      if (staff.role !== 'super_admin') {
        if (current.status !== 'draft' || fields.some((f) => !DESCRIPTIVE.has(f))) {
          throw new ApiError('STAFF_ROLE_REQUIRED');
        }
      }
      const set: Partial<typeof schema.categories.$inferInsert> = {};
      if (body.name !== undefined) set.name = body.name;
      if (body.description !== undefined) set.description = body.description;
      if (body.sort_order !== undefined) set.sortOrder = body.sort_order;
      if (body.requires_registration !== undefined)
        set.requiresRegistration = body.requires_registration;
      if (body.target_count !== undefined) set.targetCount = body.target_count;
      let action =
        body.target_count !== undefined && fields.length === 1
          ? 'category.target_update'
          : 'category.update';
      let affected: AdminCategory['affected'];

      if (body.status === 'inactive') {
        if (current.status !== 'active')
          throw new ApiError('INVALID_STATE', { status: current.status });
        affected = await this.usage(id, tx);
        if (affected.primary_count > 0) {
          if (!body.replacement_id || body.replacement_id === id) {
            throw new ApiError('IN_USE', { primary_count: affected.primary_count });
          }
          const replacement = await this.category(body.replacement_id, tx);
          if (replacement.status !== 'active') {
            throw new ApiError('IN_USE', { primary_count: affected.primary_count });
          }
        }
        set.status = 'inactive';
        set.replacementCategoryId = body.replacement_id ?? null;
        action = 'category.deactivate';
      } else if (body.status === 'active') {
        if (current.status !== 'inactive')
          throw new ApiError('INVALID_STATE', { status: current.status });
        set.status = 'active';
        set.replacementCategoryId = null;
        set.publishedAt = current.publishedAt ?? new Date();
        action = 'category.reactivate';
      }
      // An edit to a live category is a new version of the taxonomy (08 §4.8.3).
      if (current.status === 'active' || set.status) set.version = current.version + 1;

      const [row] = await tx
        .update(schema.categories)
        .set(set)
        .where(eq(schema.categories.id, id))
        .returning();
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action,
        entityType: 'category',
        entityId: id,
        before: pick(current, fields),
        after: {
          ...pick(row!, fields),
          ...(affected ? { affected, replacement_id: body.replacement_id ?? null } : {}),
        },
      });
      const counts = await this.categoryCounts(tx);
      return {
        ...this.toAdminCategory(row!, staff, counts.get(id)),
        ...(affected ? { affected } : {}),
      };
    });
  }

  async publishCategory(
    staff: StaffActor,
    id: string,
    reason: string,
    ifUpdatedAt?: string,
  ): Promise<AdminCategory> {
    return this.db.db.transaction(async (tx) => {
      const current = await this.category(id, tx);
      await this.assertUnchanged(current, ifUpdatedAt, tx);
      if (current.status !== 'draft')
        throw new ApiError('INVALID_STATE', { status: current.status });
      const [row] = await tx
        .update(schema.categories)
        .set({ status: 'active', version: current.version + 1, publishedAt: sql`now()` })
        .where(eq(schema.categories.id, id))
        .returning();
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'category.publish',
        entityType: 'category',
        entityId: id,
        before: { status: current.status, version: current.version },
        after: {
          status: 'active',
          version: row!.version,
          published_at: row!.publishedAt?.toISOString(),
        },
      });
      const counts = await this.categoryCounts(tx);
      return this.toAdminCategory(row!, staff, counts.get(id));
    });
  }

  // Services -----------------------------------------------------------------------------------

  async listServices(query: AdminServicesQuery): Promise<AdminService[]> {
    const rows = await this.db.db
      .select({
        s: schema.services,
        n: sql<number>`(SELECT count(*)::int FROM professional_services ps WHERE ps.service_id = ${schema.services.id})`,
      })
      .from(schema.services)
      .where(
        and(
          query.category_id ? eq(schema.services.categoryId, query.category_id) : undefined,
          query.active !== undefined ? eq(schema.services.active, query.active) : undefined,
        ),
      )
      .orderBy(asc(schema.services.sortOrder), asc(schema.services.name));
    return rows.map((r) => toAdminService(r.s, r.n));
  }

  async createService(
    staff: StaffActor,
    body: CreateService,
    reason: string,
  ): Promise<AdminService> {
    if (staff.role !== 'super_admin' && body.active === true) {
      throw new ApiError('STAFF_ROLE_REQUIRED', { field: 'active' });
    }
    await this.category(body.category_id);
    return this.uniqueSlug(() =>
      this.db.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(schema.services)
          .values({
            categoryId: body.category_id,
            slug: body.slug,
            name: body.name,
            sortOrder: body.sort_order ?? 0,
            // Ops propose: their services start inactive until a super admin turns them on (12 §3.6).
            active: staff.role === 'super_admin' ? (body.active ?? true) : false,
          })
          .returning();
        await this.audit.write(tx, {
          actor: { actorType: 'staff', actorId: staff.staffId, reason },
          action: 'service.create',
          entityType: 'service',
          entityId: row!.id,
          after: {
            category_id: row!.categoryId,
            slug: row!.slug,
            name: row!.name,
            active: row!.active,
          },
        });
        return toAdminService(row!, 0);
      }),
    );
  }

  async updateService(
    staff: StaffActor,
    id: string,
    body: UpdateService,
    reason: string,
  ): Promise<AdminService> {
    return this.db.db.transaction(async (tx) => {
      const [current] = await tx.select().from(schema.services).where(eq(schema.services.id, id));
      if (!current) throw new ApiError('NOT_FOUND');
      const [row] = await tx
        .update(schema.services)
        .set({
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.sort_order !== undefined ? { sortOrder: body.sort_order } : {}),
          ...(body.active !== undefined ? { active: body.active } : {}),
        })
        .where(eq(schema.services.id, id))
        .returning();
      const fields = Object.keys(body);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: body.active === false && current.active ? 'service.deactivate' : 'service.update',
        entityType: 'service',
        entityId: id,
        before: pickService(current, fields),
        after: pickService(row!, fields),
      });
      const [n] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.professionalServices)
        .where(eq(schema.professionalServices.serviceId, id));
      return toAdminService(row!, n?.n ?? 0);
    });
  }

  // Localities ---------------------------------------------------------------------------------

  async listLocalities(query: AdminLocationsQuery): Promise<AdminLocality[]> {
    const rows = await this.db.db
      .select({
        l: schema.localities,
        n: sql<number>`(SELECT count(*)::int FROM professional_localities pl
          JOIN professionals p ON p.id = pl.professional_id
          WHERE pl.locality_id = ${schema.localities.id}
            AND p.verification_status = 'verified' AND p.deleted_at IS NULL)`,
      })
      .from(schema.localities)
      .where(
        and(
          eq(schema.localities.citySlug, 'gurugram'),
          query.active !== undefined ? eq(schema.localities.active, query.active) : undefined,
        ),
      )
      .orderBy(asc(schema.localities.sortOrder), asc(schema.localities.name));
    return rows.map((r) => toAdminLocality(r.l, r.n));
  }

  async createLocality(
    staff: StaffActor,
    body: CreateLocality,
    reason: string,
  ): Promise<AdminLocality> {
    return this.uniqueSlug(() =>
      this.db.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(schema.localities)
          .values({
            citySlug: 'gurugram',
            slug: body.slug,
            name: body.name,
            zone: body.zone ?? null,
            pincode: body.pincode ?? null,
            sortOrder: body.sort_order ?? 0,
          })
          .returning();
        await this.audit.write(tx, {
          actor: { actorType: 'staff', actorId: staff.staffId, reason },
          action: 'locality.create',
          entityType: 'locality',
          entityId: row!.id,
          after: { slug: row!.slug, name: row!.name, zone: row!.zone },
        });
        return toAdminLocality(row!, 0);
      }),
    );
  }

  async updateLocality(
    staff: StaffActor,
    id: string,
    body: UpdateLocality,
    reason: string,
  ): Promise<AdminLocality> {
    return this.db.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(schema.localities)
        .where(eq(schema.localities.id, id));
      if (!current) throw new ApiError('NOT_FOUND');
      const [row] = await tx
        .update(schema.localities)
        .set({
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.zone !== undefined ? { zone: body.zone } : {}),
          ...(body.pincode !== undefined ? { pincode: body.pincode } : {}),
          ...(body.sort_order !== undefined ? { sortOrder: body.sort_order } : {}),
          ...(body.active !== undefined ? { active: body.active } : {}),
        })
        .where(eq(schema.localities.id, id))
        .returning();
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: body.active === false && current.active ? 'locality.deactivate' : 'locality.update',
        entityType: 'locality',
        entityId: id,
        before: { name: current.name, zone: current.zone, active: current.active },
        after: { name: row!.name, zone: row!.zone, active: row!.active },
      });
      return toAdminLocality(row!, 0);
    });
  }

  // Helpers ------------------------------------------------------------------------------------

  private async category(id: string, runner: Runner = this.db.db): Promise<CategoryRow> {
    const [row] = await runner
      .select()
      .from(schema.categories)
      .where(eq(schema.categories.id, id))
      .for('update');
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  /**
   * Conflict on save (ADM-14): the editor sends the `updated_at` it loaded. If the row has moved
   * on, the answer names the staff member who last wrote it and when, from the audit log.
   * Compared at millisecond precision, as the API reports `updated_at`.
   */
  private async assertUnchanged(current: CategoryRow, ifUpdatedAt: string | undefined, tx: Tx) {
    if (ifUpdatedAt === undefined) return;
    if (current.updatedAt.getTime() === Date.parse(ifUpdatedAt)) return;
    const [last] = await tx
      .select({ name: schema.staff.name, at: schema.auditLog.createdAt })
      .from(schema.auditLog)
      .leftJoin(schema.staff, eq(schema.staff.id, schema.auditLog.actorId))
      .where(
        and(
          eq(schema.auditLog.entityType, 'category'),
          eq(schema.auditLog.entityId, current.id),
          eq(schema.auditLog.actorType, 'staff'),
        ),
      )
      .orderBy(desc(schema.auditLog.createdAt), desc(schema.auditLog.id))
      .limit(1);
    throw new ApiError('INVALID_STATE', {
      reason: 'changed',
      changed_by: last?.name ?? null,
      changed_at: current.updatedAt.toISOString(),
    });
  }

  private async usage(id: string, runner: Runner) {
    const [primary] = await runner
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.professionals)
      .where(
        and(eq(schema.professionals.primaryCategoryId, id), isNull(schema.professionals.deletedAt)),
      );
    const [additional] = await runner
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.professionalCategories)
      .innerJoin(
        schema.professionals,
        eq(schema.professionals.id, schema.professionalCategories.professionalId),
      )
      .where(
        and(
          eq(schema.professionalCategories.categoryId, id),
          isNull(schema.professionals.deletedAt),
          ne(schema.professionals.primaryCategoryId, id),
        ),
      );
    return { primary_count: primary?.n ?? 0, additional_count: additional?.n ?? 0 };
  }

  private async categoryCounts(runner: Runner = this.db.db) {
    const rows = await runner
      .select({
        id: schema.categories.id,
        services: sql<number>`(SELECT count(*)::int FROM services s WHERE s.category_id = ${schema.categories.id})`,
        verified: sql<number>`(SELECT count(*)::int FROM professionals p
          WHERE p.primary_category_id = ${schema.categories.id}
            AND p.verification_status = 'verified' AND p.deleted_at IS NULL)`,
      })
      .from(schema.categories);
    return new Map(rows.map((r) => [r.id, { services: r.services, verified: r.verified }]));
  }

  private toAdminCategory(
    r: CategoryRow,
    staff: StaffActor,
    counts: { services: number; verified: number } | undefined,
  ): AdminCategory {
    return {
      id: r.id,
      slug: r.slug,
      name: r.name,
      description: r.description,
      status: r.status,
      requires_registration: r.requiresRegistration ?? null,
      target_count: staff.role === 'support' ? null : r.targetCount,
      version: r.version,
      published_at: r.publishedAt?.toISOString() ?? null,
      sort_order: r.sortOrder,
      services_count: counts?.services ?? 0,
      verified_count: counts?.verified ?? 0,
      updated_at: r.updatedAt.toISOString(),
    };
  }

  private async uniqueSlug<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (err) {
      if (pgCode(err) === UNIQUE_VIOLATION) throw new ApiError('ALREADY_EXISTS', { field: 'slug' });
      throw err;
    }
  }
}

const CATEGORY_KEYS: Record<string, keyof CategoryRow> = {
  name: 'name',
  description: 'description',
  sort_order: 'sortOrder',
  requires_registration: 'requiresRegistration',
  target_count: 'targetCount',
  status: 'status',
  replacement_id: 'replacementCategoryId',
};

function pick(row: CategoryRow, fields: string[]): Record<string, unknown> {
  return Object.fromEntries(fields.map((f) => [f, row[CATEGORY_KEYS[f] ?? 'id'] ?? null]));
}

function pickService(row: ServiceRow, fields: string[]): Record<string, unknown> {
  const map: Record<string, unknown> = {
    name: row.name,
    sort_order: row.sortOrder,
    active: row.active,
  };
  return Object.fromEntries(fields.map((f) => [f, map[f]]));
}

function toAdminService(s: ServiceRow, count: number): AdminService {
  return {
    id: s.id,
    category_id: s.categoryId,
    slug: s.slug,
    name: s.name,
    sort_order: s.sortOrder,
    active: s.active,
    professionals_count: count,
  };
}

function toAdminLocality(l: LocalityRow, verified: number): AdminLocality {
  return {
    id: l.id,
    city_slug: 'gurugram',
    slug: l.slug,
    name: l.name,
    zone: l.zone,
    pincode: l.pincode,
    sort_order: l.sortOrder,
    active: l.active,
    verified_professionals: verified,
  };
}
