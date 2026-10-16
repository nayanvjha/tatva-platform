import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateProfessional,
  Locality,
  MissingItem,
  ProfessionalSelf,
  ProfessionalUpdateResult,
  Service,
  SetCategories,
  SetLocalities,
  UpdateProfessional,
} from '@tatva/contracts';
import { type DbHandle, readyPortfolioImageCountSql, schema } from '@tatva/db';
import type { Storage } from '@tatva/storage';
import { and, asc, eq, inArray, notInArray, or, sql } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB, STORAGE } from '../../infra/infra.module';
import { isReady } from '../files/files.service';
import { PortfolioViews } from '../portfolio/portfolio-views';
import { ownerPublicReason } from '../portfolio/rules';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { TaxonomyService, toCategory, toLocality, toService } from '../taxonomy/taxonomy.service';
import { checkedDocTypes, verificationStillMissing } from '../verification/verification-reads';

type Runner = DbHandle['db'] | Tx;
type ProRow = typeof schema.professionals.$inferSelect;
type CategoryRow = typeof schema.categories.$inferSelect;

interface Caller {
  userId: string;
  status: string;
}

const RESERVED_SLUGS = new Set(['me', 'new', 'edit', 'admin', 'api']);

/**
 * Professional self-service (08 §2.6, REQ-PRO). Every write recomputes
 * `profile_missing_items` in the same transaction. The re-review rule for verified professionals
 * arrives with verification (P7); nobody can be verified before then, so every change applies at
 * once and `review_required` is false (D-P4-03).
 */
@Injectable()
export class ProfessionalsService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly taxonomy: TaxonomyService,
    private readonly audit: AuditService,
    @Inject(STORAGE) private readonly storage: Storage,
    private readonly settings: SettingsService,
    private readonly portfolio: PortfolioViews,
  ) {}

  async get(userId: string): Promise<ProfessionalSelf> {
    const row = await this.row(userId);
    if (!row) throw new ApiError('NOT_FOUND', { reason: 'not_started' });
    return this.self(row);
  }

  async create(caller: Caller, body: CreateProfessional): Promise<ProfessionalSelf> {
    return this.db.db.transaction(async (tx) => {
      if (await this.row(caller.userId, tx)) throw new ApiError('PROFESSIONAL_PROFILE_EXISTS');
      const additional = body.additional_category_ids ?? [];
      const categories = await this.checkCategories(body.primary_category_id, additional, tx);
      this.checkCoa(categories, body.coa_registration_no ?? null);

      const [user] = await tx
        .select({ name: schema.users.name })
        .from(schema.users)
        .where(eq(schema.users.id, caller.userId));
      const displayName = body.display_name ?? user?.name;
      if (!displayName) {
        throw new ApiError('VALIDATION_FAILED', {
          fields: [{ path: 'display_name', rule: 'required' }],
        });
      }
      const [row] = await tx
        .insert(schema.professionals)
        .values({
          userId: caller.userId,
          slug: await this.uniqueSlug(displayName, tx),
          displayName,
          businessName: body.business_name ?? null,
          primaryCategoryId: body.primary_category_id,
          yearsExperience: body.years_experience ?? null,
          teamSize: body.team_size ?? null,
          gstin: body.gstin ?? null,
          coaRegistrationNo: body.coa_registration_no ?? null,
          onboardingStep: 'P-02',
        })
        .returning();
      if (additional.length > 0) {
        await tx
          .insert(schema.professionalCategories)
          .values(additional.map((categoryId) => ({ professionalId: row!.id, categoryId })));
      }
      await this.refreshMissing(row!.id, tx);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: caller.userId },
        action: 'professional.create',
        entityType: 'professional',
        entityId: row!.id,
        after: { fields: Object.keys(body).sort() },
      });
      return this.self((await this.row(caller.userId, tx))!, tx);
    });
  }

  async update(caller: Caller, body: UpdateProfessional): Promise<ProfessionalUpdateResult> {
    return this.db.db.transaction(async (tx) => {
      const row = await this.requireRow(caller.userId, tx);
      if (body.coa_registration_no === null) {
        const held = await this.heldCategories(row, tx);
        this.checkCoa(held, null);
      }
      const set: Partial<typeof schema.professionals.$inferInsert> = {};
      if (body.display_name !== undefined) set.displayName = body.display_name; // slug stays (REQ-DISC-011)
      if (body.business_name !== undefined) set.businessName = body.business_name;
      if (body.headline !== undefined) set.headline = body.headline;
      if (body.bio !== undefined) set.bio = body.bio;
      if (body.years_experience !== undefined) set.yearsExperience = body.years_experience;
      if (body.team_size !== undefined) set.teamSize = body.team_size;
      if (body.gstin !== undefined) set.gstin = body.gstin;
      if (body.coa_registration_no !== undefined) set.coaRegistrationNo = body.coa_registration_no;
      if (body.onboarding_step !== undefined) set.onboardingStep = body.onboarding_step;
      if (body.cover_file_id !== undefined && body.cover_file_id !== row.coverFileId) {
        if (body.cover_file_id !== null)
          await this.checkCover(caller.userId, body.cover_file_id, tx);
        set.coverFileId = body.cover_file_id;
        // The replaced image has no other use (D-P5-09); J-15 removes it.
        if (row.coverFileId) {
          await tx
            .update(schema.files)
            .set({ deletedAt: sql`now()` })
            .where(eq(schema.files.id, row.coverFileId));
        }
      }
      if (body.onboarding_completed && !row.onboardingCompletedAt) {
        set.onboardingCompletedAt = new Date();
      }
      if (Object.keys(set).length > 0) {
        await tx.update(schema.professionals).set(set).where(eq(schema.professionals.id, row.id));
      }
      await this.refreshMissing(row.id, tx);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: caller.userId },
        action: 'professional.update',
        entityType: 'professional',
        entityId: row.id,
        after: { fields: Object.keys(body).sort() },
      });
      return {
        professional: await this.self((await this.row(caller.userId, tx))!, tx),
        review_required: false,
      };
    });
  }

  async setCategories(caller: Caller, body: SetCategories): Promise<ProfessionalUpdateResult> {
    return this.db.db.transaction(async (tx) => {
      const row = await this.requireRow(caller.userId, tx);
      const categories = await this.checkCategories(
        body.primary_category_id,
        body.additional_category_ids,
        tx,
      );
      this.checkCoa(categories, row.coaRegistrationNo);
      const before = [row.primaryCategoryId, ...(await this.additionalIds(row.id, tx))];
      await tx
        .update(schema.professionals)
        .set({ primaryCategoryId: body.primary_category_id })
        .where(eq(schema.professionals.id, row.id));
      await tx
        .delete(schema.professionalCategories)
        .where(eq(schema.professionalCategories.professionalId, row.id));
      if (body.additional_category_ids.length > 0) {
        await tx.insert(schema.professionalCategories).values(
          body.additional_category_ids.map((categoryId) => ({
            professionalId: row.id,
            categoryId,
          })),
        );
      }
      // Services must belong to a held category: drop the ones that no longer do.
      const held = [body.primary_category_id, ...body.additional_category_ids];
      await tx
        .delete(schema.professionalServices)
        .where(
          and(
            eq(schema.professionalServices.professionalId, row.id),
            inArray(
              schema.professionalServices.serviceId,
              tx
                .select({ id: schema.services.id })
                .from(schema.services)
                .where(notInArray(schema.services.categoryId, held)),
            ),
          ),
        );
      await this.refreshMissing(row.id, tx);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: caller.userId },
        action: 'professional.categories_update',
        entityType: 'professional',
        entityId: row.id,
        before: { category_ids: before },
        after: { category_ids: held },
      });
      return {
        professional: await this.self((await this.row(caller.userId, tx))!, tx),
        review_required: false,
      };
    });
  }

  async setLocalities(caller: Caller, body: SetLocalities): Promise<{ localities: Locality[] }> {
    return this.db.db.transaction(async (tx) => {
      const row = await this.requireRow(caller.userId, tx);
      const active = await tx
        .select()
        .from(schema.localities)
        .where(and(eq(schema.localities.citySlug, 'gurugram'), eq(schema.localities.active, true)))
        .orderBy(asc(schema.localities.sortOrder));
      let chosen = active;
      if ('locality_ids' in body) {
        const wanted = new Set(body.locality_ids);
        chosen = active.filter((l) => wanted.has(l.id));
        if (chosen.length !== wanted.size) {
          throw new ApiError('CATEGORY_INACTIVE', { reason: 'locality_inactive' });
        }
      }
      if (chosen.length === 0) {
        throw new ApiError('VALIDATION_FAILED', {
          fields: [{ path: 'locality_ids', rule: 'min_one' }],
        });
      }
      await tx
        .delete(schema.professionalLocalities)
        .where(eq(schema.professionalLocalities.professionalId, row.id));
      await tx
        .insert(schema.professionalLocalities)
        .values(chosen.map((l) => ({ professionalId: row.id, localityId: l.id })));
      await this.refreshMissing(row.id, tx);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: caller.userId },
        action: 'professional.localities_update',
        entityType: 'professional',
        entityId: row.id,
        after: { locality_count: chosen.length, all_gurugram: 'all_gurugram' in body },
      });
      return { localities: chosen.map(toLocality) };
    });
  }

  async setServices(caller: Caller, serviceIds: string[]): Promise<{ services: Service[] }> {
    return this.db.db.transaction(async (tx) => {
      const row = await this.requireRow(caller.userId, tx);
      const wanted = [...new Set(serviceIds)];
      const held = new Set([row.primaryCategoryId, ...(await this.additionalIds(row.id, tx))]);
      const found =
        wanted.length === 0
          ? []
          : await tx.select().from(schema.services).where(inArray(schema.services.id, wanted));
      if (found.length !== wanted.length || found.some((s) => !s.active)) {
        throw new ApiError('CATEGORY_INACTIVE', { reason: 'service_inactive' });
      }
      if (found.some((s) => !held.has(s.categoryId))) throw new ApiError('SERVICE_NOT_IN_CATEGORY');
      await tx
        .delete(schema.professionalServices)
        .where(eq(schema.professionalServices.professionalId, row.id));
      if (found.length > 0) {
        await tx
          .insert(schema.professionalServices)
          .values(found.map((s) => ({ professionalId: row.id, serviceId: s.id })));
      }
      await this.refreshMissing(row.id, tx);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: caller.userId },
        action: 'professional.services_update',
        entityType: 'professional',
        entityId: row.id,
        after: { service_count: found.length },
      });
      const sorted = [...found].sort(
        (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
      );
      return { services: sorted.map(toService) };
    });
  }

  private async row(userId: string, runner: Runner = this.db.db): Promise<ProRow | null> {
    const [row] = await runner
      .select()
      .from(schema.professionals)
      .where(eq(schema.professionals.userId, userId));
    return row && !row.deletedAt ? row : null;
  }

  private async requireRow(userId: string, tx: Tx): Promise<ProRow> {
    const row = await this.row(userId, tx);
    if (!row) throw new ApiError('NOT_FOUND', { reason: 'not_started' });
    return row;
  }

  private async additionalIds(professionalId: string, runner: Runner): Promise<string[]> {
    const rows = await runner
      .select({ id: schema.professionalCategories.categoryId })
      .from(schema.professionalCategories)
      .where(eq(schema.professionalCategories.professionalId, professionalId));
    return rows.map((r) => r.id);
  }

  private async heldCategories(row: ProRow, runner: Runner): Promise<CategoryRow[]> {
    return this.taxonomy.categoriesByIds(
      [row.primaryCategoryId, ...(await this.additionalIds(row.id, runner))],
      runner,
    );
  }

  /** Active, distinct, additional differ from primary (422 CATEGORY_INACTIVE). */
  private async checkCategories(
    primary: string,
    additional: string[],
    runner: Runner,
  ): Promise<CategoryRow[]> {
    const ids = [primary, ...additional];
    if (new Set(ids).size !== ids.length) {
      throw new ApiError('VALIDATION_FAILED', {
        fields: [{ path: 'additional_category_ids', rule: 'distinct' }],
      });
    }
    const rows = await this.taxonomy.categoriesByIds(ids, runner);
    const inactive = ids.filter((id) => rows.find((r) => r.id === id)?.status !== 'active');
    if (inactive.length > 0) throw new ApiError('CATEGORY_INACTIVE', { category_ids: inactive });
    return rows;
  }

  /** SC-07, FND-PRO-4: a category requiring COA registration needs the number. */
  private checkCoa(categories: CategoryRow[], coaNumber: string | null): void {
    if (!coaNumber && categories.some((c) => c.requiresRegistration === 'coa')) {
      throw new ApiError('COA_REQUIRED');
    }
  }

  /** Lowercase ASCII from the display name; collisions get a short random suffix. */
  private async uniqueSlug(displayName: string, runner: Runner): Promise<string> {
    let base = displayName
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/g, '');
    if (!base || RESERVED_SLUGS.has(base) || base.startsWith('former-')) {
      base = base ? `pro-${base}` : 'pro';
    }
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const candidate =
        attempt === 0 ? base : `${base}-${randomBytes(3).toString('hex').slice(0, 4)}`;
      const [taken] = await runner
        .select({ id: schema.professionals.id })
        .from(schema.professionals)
        .where(
          or(
            eq(schema.professionals.slug, candidate),
            sql`${candidate} = ANY (${schema.professionals.previousSlugs})`,
          ),
        );
      if (!taken) return candidate;
    }
    throw new ApiError('INTERNAL_ERROR');
  }

  /** 08 §2.6: own file, purpose `cover`, clean and approved (422 `FILE_NOT_READY` otherwise). */
  private async checkCover(userId: string, fileId: string, tx: Tx): Promise<void> {
    const [file] = await tx
      .select()
      .from(schema.files)
      .where(
        and(
          eq(schema.files.id, fileId),
          eq(schema.files.ownerUserId, userId),
          eq(schema.files.purpose, 'cover'),
          sql`${schema.files.deletedAt} IS NULL`,
        ),
      );
    if (!file) {
      throw new ApiError('VALIDATION_FAILED', {
        fields: [{ field: 'cover_file_id', rule: 'not_own_cover_file' }],
      });
    }
    if (!isReady(file)) {
      throw new ApiError('FILE_NOT_READY', {
        scan_status: file.scanStatus,
        moderation_status: file.moderationStatus,
      });
    }
  }

  /** The owner's view: a fresh 5-minute signed link to the display derivative (10 §6.3). */
  private async coverUrl(fileId: string | null, runner: Runner): Promise<string | null> {
    if (!fileId) return null;
    const [file] = await runner.select().from(schema.files).where(eq(schema.files.id, fileId));
    if (!file || file.deletedAt || !isReady(file) || !file.variants.display) return null;
    return (await this.storage.signedRead(file.variants.display, 'image/jpeg')).url;
  }

  /**
   * REQ-PRO-008: recomputes `profile_missing_items` in the caller's transaction. The portfolio
   * module calls it after every change that can move the ready photo count.
   */
  async refreshMissing(professionalId: string, tx: Tx): Promise<void> {
    const [row] = await tx
      .select()
      .from(schema.professionals)
      .where(eq(schema.professionals.id, professionalId));
    const categories = await this.heldCategories(row!, tx);
    const missing: MissingItem[] = [];
    if (!row!.businessName) missing.push('business_name');
    if (!row!.bio) missing.push('bio');
    const primary = categories.find((c) => c.id === row!.primaryCategoryId);
    if (primary?.status !== 'active') missing.push('primary_category');
    // Services count as missing only where a held category offers some (07 G-08, D-P4-02).
    const [offered] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.services)
      .where(
        and(
          inArray(
            schema.services.categoryId,
            categories.map((c) => c.id),
          ),
          eq(schema.services.active, true),
        ),
      );
    const [chosen] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.professionalServices)
      .where(eq(schema.professionalServices.professionalId, professionalId));
    if ((offered?.n ?? 0) > 0 && (chosen?.n ?? 0) === 0) missing.push('services');
    const [localities] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.professionalLocalities)
      .where(eq(schema.professionalLocalities.professionalId, professionalId));
    if ((localities?.n ?? 0) === 0) missing.push('localities');
    // D-P6-09: at least `min_onboarding_images` ready photos across non-deleted projects.
    // Photos waiting for staff review, held or removed do not count (D-RW-04).
    const { min_onboarding_images: minImages } = await this.settings.get(
      SETTING.professionalLimits.key,
      SETTING.professionalLimits.schema,
    );
    const [ready] = await tx.execute<{ n: number }>(
      sql`SELECT ${sql.raw(readyPortfolioImageCountSql('pr'))} AS n FROM professionals pr WHERE pr.id = ${professionalId}`,
    );
    if (Number(ready?.n ?? 0) < minImages) missing.push('portfolio_images');
    // Verification leaves the list once a case is in review, sent back or verified (D-P7-41).
    if (await verificationStillMissing(tx, professionalId, row!.verificationStatus)) {
      missing.push('verification_documents');
    }
    await tx
      .update(schema.professionals)
      .set({ profileMissingItems: missing })
      .where(eq(schema.professionals.id, professionalId));
  }

  private async self(row: ProRow, runner: Runner = this.db.db): Promise<ProfessionalSelf> {
    const categories = await this.heldCategories(row, runner);
    const primary = categories.find((c) => c.id === row.primaryCategoryId)!;
    const additional = categories
      .filter((c) => c.id !== row.primaryCategoryId)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const services = await runner
      .select({ s: schema.services })
      .from(schema.professionalServices)
      .innerJoin(schema.services, eq(schema.services.id, schema.professionalServices.serviceId))
      .where(eq(schema.professionalServices.professionalId, row.id))
      .orderBy(asc(schema.services.sortOrder), asc(schema.services.name));
    const localities = await runner
      .select({ l: schema.localities })
      .from(schema.professionalLocalities)
      .innerJoin(
        schema.localities,
        eq(schema.localities.id, schema.professionalLocalities.localityId),
      )
      .where(eq(schema.professionalLocalities.professionalId, row.id))
      .orderBy(asc(schema.localities.sortOrder));
    const [user] = await runner
      .select({ status: schema.users.status })
      .from(schema.users)
      .where(eq(schema.users.id, row.userId));
    const reason = ownerPublicReason({
      userStatus: user?.status ?? 'active',
      verificationStatus: row.verificationStatus,
      hasActiveCategory: categories.some((c) => c.status === 'active'),
    });
    const ownProjects = await this.portfolio.ownList(row, runner);
    return {
      id: row.id,
      slug: row.slug,
      display_name: row.displayName,
      business_name: row.businessName,
      headline: row.headline,
      bio: row.bio,
      primary_category: toCategory(primary),
      categories: [primary, ...additional].map(toCategory),
      services: services.map((r) => toService(r.s)),
      localities: localities.map((r) => toLocality(r.l)),
      years_experience: row.yearsExperience,
      team_size: row.teamSize,
      cover_file_id: row.coverFileId,
      cover_image_url: await this.coverUrl(row.coverFileId, runner),
      verification: {
        verified_at: row.verifiedAt?.toISOString() ?? null,
        checked_doc_types: await checkedDocTypes(runner, row.id, row.verificationStatus),
        coa_checked_at: row.coaCheckedAt?.toISOString() ?? null,
      },
      projects: ownProjects.filter((p) => p.public),
      gstin: row.gstin,
      coa_registration_no: row.coaRegistrationNo,
      coa_checked_at: row.coaCheckedAt?.toISOString() ?? null,
      verification_status: row.verificationStatus,
      verified_at: row.verifiedAt?.toISOString() ?? null,
      onboarding_step: (row.onboardingStep as ProfessionalSelf['onboarding_step']) ?? null,
      onboarding_completed_at: row.onboardingCompletedAt?.toISOString() ?? null,
      profile_missing_items: row.profileMissingItems as MissingItem[],
      publishing_suspended_at: row.publishingSuspendedAt?.toISOString() ?? null,
      pending_changes: {},
      own_projects: ownProjects,
      public: reason === null,
      public_reason: reason,
    };
  }
}
