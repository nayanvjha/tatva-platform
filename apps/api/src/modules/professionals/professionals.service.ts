import { Inject, Injectable, Logger } from '@nestjs/common';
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
import { RESERVED_SLUGS as PUBLIC_RESERVED_SLUGS, type ServerEventProps } from '@tatva/contracts';
import { type DbHandle, readyPortfolioImageCountSql, schema } from '@tatva/db';
import type { Storage, VerificationSlaData } from '@tatva/storage';
import type { Queue } from 'bullmq';
import { and, asc, eq, inArray, notInArray, or, sql } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import {
  ServerEventsService,
  type ServerEventActor,
} from '../../common/analytics/server-events.service';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB, MAINTENANCE_JOBS, STORAGE } from '../../infra/infra.module';
import { isReady } from '../files/files.service';
import { PortfolioViews } from '../portfolio/portfolio-views';
import { ownerPublicReason } from '../portfolio/rules';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { TaxonomyService, toCategory, toLocality, toService } from '../taxonomy/taxonomy.service';
import { requirementsStandard } from '../verification/requirements';
import {
  GUARDED_PROFILE_FIELDS,
  proposeChanges,
  type CategorySet,
  type GuardedProfileField,
  type ProposedChanges,
} from '../verification/rereview';
import { enqueueSlaJob } from '../verification/sla-job';
import { OPEN_CASE_STATUSES } from '../verification/state';
import {
  checkedDocTypes,
  latestCase,
  verificationStillMissing,
  type CaseRow,
} from '../verification/verification-reads';

type Runner = DbHandle['db'] | Tx;
type ProRow = typeof schema.professionals.$inferSelect;
type CategoryRow = typeof schema.categories.$inferSelect;

interface Caller {
  userId: string;
  status: string;
}

/** Never generated: route words, plus the public reserved slugs (SEO-001, D-P8-63). */
const RESERVED_SLUGS = new Set(['me', 'new', 'edit', 'admin', 'api', ...PUBLIC_RESERVED_SLUGS]);

/**
 * Professional self-service (08 §2.6, REQ-PRO). Every write recomputes
 * `profile_missing_items` in the same transaction. For a verified professional, changes to the
 * business name, GSTIN, COA number, the primary category or a new COA category wait on a
 * re-review case and `review_required` is true; everything else applies at once (VERIFY-021,
 * D-P7-17, closing D-P4-03).
 */
@Injectable()
export class ProfessionalsService {
  private readonly logger = new Logger(ProfessionalsService.name);

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly taxonomy: TaxonomyService,
    private readonly audit: AuditService,
    @Inject(STORAGE) private readonly storage: Storage,
    private readonly settings: SettingsService,
    private readonly portfolio: PortfolioViews,
    @Inject(MAINTENANCE_JOBS) private readonly maintenance: Queue<VerificationSlaData>,
    private readonly events: ServerEventsService,
  ) {}

  /**
   * `pro_profile_edited` (13 §2.3.3; P15 7.8): a profile write after onboarding is complete,
   * naming the changed keys, never their values. Onboarding writes are the client's
   * `pro_onboarding_step_completed` instead.
   */
  private async edited(
    tx: Tx,
    row: ProRow,
    fields: ServerEventProps<'pro_profile_edited'>['fields_changed'],
    reviewRequired: boolean,
  ): Promise<void> {
    if (!row.onboardingCompletedAt || fields.length === 0) return;
    const actor: ServerEventActor = { userId: row.userId, role: 'professional' };
    await this.events.write(tx, actor, 'pro_profile_edited', {
      professional_id: row.id,
      fields_changed: fields,
      review_required: reviewRequired,
    });
  }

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
    let reReview: CaseRow | null = null;
    const result = await this.db.db.transaction(async (tx) => {
      const row = await this.requireRow(caller.userId, tx, true);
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
      // A verified professional's sensitive details wait for ops (D-P7-17).
      const changes: ProposedChanges = {};
      if (row.verificationStatus === 'verified') {
        const current: Record<GuardedProfileField, string | null> = {
          business_name: row.businessName,
          gstin: row.gstin,
          coa_registration_no: row.coaRegistrationNo,
        };
        const setKey = {
          business_name: 'businessName',
          gstin: 'gstin',
          coa_registration_no: 'coaRegistrationNo',
        } as const;
        for (const field of GUARDED_PROFILE_FIELDS) {
          const value = body[field];
          if (value === undefined) continue;
          delete set[setKey[field]];
          if (value !== current[field]) changes[field] = { from: current[field], to: value };
        }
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
      if (Object.keys(changes).length > 0) {
        reReview = await this.proposeReReview(caller.userId, row.id, changes, tx);
      }
      const FIELD = {
        display_name: 'display_name',
        business_name: 'business_name',
        headline: 'headline',
        bio: 'bio',
        years_experience: 'years_experience',
        cover_file_id: 'cover',
        team_size: 'other',
        gstin: 'other',
        coa_registration_no: 'other',
      } as const;
      const fields = [
        ...new Set(
          Object.keys(body)
            .filter((k): k is keyof typeof FIELD => k in FIELD)
            .map((k) => FIELD[k]),
        ),
      ];
      await this.edited(tx, row, fields, Object.keys(changes).length > 0);
      return {
        professional: await this.self((await this.row(caller.userId, tx))!, tx),
        review_required: Object.keys(changes).length > 0,
      };
    });
    if (reReview) await enqueueSlaJob(this.maintenance, reReview, this.logger);
    return result;
  }

  async setCategories(caller: Caller, body: SetCategories): Promise<ProfessionalUpdateResult> {
    let reReview: CaseRow | null = null;
    const result = await this.db.db.transaction(async (tx) => {
      const row = await this.requireRow(caller.userId, tx, true);
      const categories = await this.checkCategories(
        body.primary_category_id,
        body.additional_category_ids,
        tx,
      );
      this.checkCoa(categories, row.coaRegistrationNo);
      const before = [row.primaryCategoryId, ...(await this.additionalIds(row.id, tx))];
      const held = [body.primary_category_id, ...body.additional_category_ids];
      // A verified professional's new primary category, or a new category that needs COA
      // registration, waits for ops as one change of the whole set (D-P7-17, D-P7-71).
      if (row.verificationStatus === 'verified') {
        const heldBefore = await this.heldCategories(row, tx);
        const coaBefore = new Set(
          heldBefore.filter((c) => c.requiresRegistration === 'coa').map((c) => c.id),
        );
        const addsCoa = categories.some(
          (c) => c.requiresRegistration === 'coa' && !coaBefore.has(c.id),
        );
        const primaryChanges = body.primary_category_id !== row.primaryCategoryId;
        if (primaryChanges || addsCoa) {
          const from: CategorySet = {
            primary_category_id: row.primaryCategoryId,
            additional_category_ids: before.slice(1),
          };
          const to: CategorySet = {
            primary_category_id: body.primary_category_id,
            additional_category_ids: [...body.additional_category_ids],
          };
          const changes: ProposedChanges = primaryChanges
            ? { primary_category: { from, to } }
            : { coa_category: { from, to } };
          await this.audit.write(tx, {
            actor: { actorType: 'user', actorId: caller.userId },
            action: 'professional.categories_update',
            entityType: 'professional',
            entityId: row.id,
            before: { category_ids: before },
            after: { category_ids: held, review_required: true },
          });
          reReview = await this.proposeReReview(caller.userId, row.id, changes, tx);
          await this.edited(tx, row, categoryFields(row.primaryCategoryId, body), true);
          return {
            professional: await this.self((await this.row(caller.userId, tx))!, tx),
            review_required: true,
          };
        }
      }
      await this.applyCategories(tx, row.id, to(body));
      await this.refreshMissing(row.id, tx);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: caller.userId },
        action: 'professional.categories_update',
        entityType: 'professional',
        entityId: row.id,
        before: { category_ids: before },
        after: { category_ids: held },
      });
      await this.edited(tx, row, categoryFields(row.primaryCategoryId, body), false);
      return {
        professional: await this.self((await this.row(caller.userId, tx))!, tx),
        review_required: false,
      };
    });
    if (reReview) await enqueueSlaJob(this.maintenance, reReview, this.logger);
    return result;
  }

  /**
   * Writes a categories set: primary, additional, and drops services no held category offers.
   * Shared by the owner route and the re-review decision (D-P7-17).
   */
  private async applyCategories(tx: Tx, professionalId: string, set: CategorySet): Promise<void> {
    await tx
      .update(schema.professionals)
      .set({ primaryCategoryId: set.primary_category_id })
      .where(eq(schema.professionals.id, professionalId));
    await tx
      .delete(schema.professionalCategories)
      .where(eq(schema.professionalCategories.professionalId, professionalId));
    const additional = set.additional_category_ids.filter((id) => id !== set.primary_category_id);
    if (additional.length > 0) {
      await tx
        .insert(schema.professionalCategories)
        .values(additional.map((categoryId) => ({ professionalId, categoryId })));
    }
    // Services must belong to a held category: drop the ones that no longer do.
    const held = [set.primary_category_id, ...additional];
    await tx
      .delete(schema.professionalServices)
      .where(
        and(
          eq(schema.professionalServices.professionalId, professionalId),
          inArray(
            schema.professionalServices.serviceId,
            tx
              .select({ id: schema.services.id })
              .from(schema.services)
              .where(notInArray(schema.services.categoryId, held)),
          ),
        ),
      );
  }

  /**
   * A re-review approved (route 12, D-P7-17): the proposed values replace the public ones in the
   * decision's transaction. A category that has become inactive since is refused (422
   * `CATEGORY_INACTIVE`) so ops can ask for more instead.
   */
  async applyProposedChanges(
    tx: Tx,
    professionalId: string,
    changes: Record<string, unknown>,
  ): Promise<void> {
    const c = changes as ProposedChanges;
    const set: Partial<typeof schema.professionals.$inferInsert> = {};
    if (c.business_name) set.businessName = c.business_name.to;
    if (c.gstin) set.gstin = c.gstin.to;
    if (c.coa_registration_no) set.coaRegistrationNo = c.coa_registration_no.to;
    if (Object.keys(set).length > 0) {
      await tx
        .update(schema.professionals)
        .set(set)
        .where(eq(schema.professionals.id, professionalId));
    }
    const categories = c.primary_category?.to ?? c.coa_category?.to;
    if (categories) {
      const rows = await this.checkCategories(
        categories.primary_category_id,
        categories.additional_category_ids.filter((id) => id !== categories.primary_category_id),
        tx,
      );
      const [pro] = await tx
        .select({ coa: schema.professionals.coaRegistrationNo })
        .from(schema.professionals)
        .where(eq(schema.professionals.id, professionalId));
      this.checkCoa(rows, pro?.coa ?? null);
      await this.applyCategories(tx, professionalId, categories);
    }
    await this.refreshMissing(professionalId, tx);
  }

  private async proposeReReview(
    userId: string,
    professionalId: string,
    changes: ProposedChanges,
    tx: Tx,
  ): Promise<CaseRow> {
    const standard = requirementsStandard(
      await this.settings.get(
        SETTING.verificationRequirements.key,
        SETTING.verificationRequirements.schema,
      ),
    );
    const slaHours = await this.settings.get(
      SETTING.verificationSlaHours.key,
      SETTING.verificationSlaHours.schema,
    );
    const c = await proposeChanges(tx, {
      professionalId,
      changes,
      requirementsVersion: standard.version,
      slaHours,
    });
    await this.audit.write(tx, {
      actor: { actorType: 'user', actorId: userId },
      action: 'verification.change_submitted',
      entityType: 'verification_case',
      entityId: c.id,
      after: { fields: Object.keys(changes).sort() },
    });
    return c;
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
      await this.edited(tx, row, ['localities'], false);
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
      await this.edited(tx, row, ['services'], false);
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

  private async requireRow(userId: string, tx: Tx, lock = false): Promise<ProRow> {
    const row = lock ? await this.lockedRow(userId, tx) : await this.row(userId, tx);
    if (!row) throw new ApiError('NOT_FOUND', { reason: 'not_started' });
    return row;
  }

  /** The row locked for update, so a re-review and a staff decision never interleave. */
  private async lockedRow(userId: string, tx: Tx): Promise<ProRow | null> {
    const [row] = await tx
      .select()
      .from(schema.professionals)
      .where(eq(schema.professionals.userId, userId))
      .for('update');
    return row && !row.deletedAt ? row : null;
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
    // 13 §2.3.3: the first time every required item is present, in the transaction that did it.
    // It is the professional's milestone even when a staff approval completes it (D-P15-17).
    if (missing.length === 0) {
      const [before] = (await tx.execute(sql`
        SELECT 1 AS one FROM analytics_events
         WHERE name = 'profile_completed' AND entity_id = ${professionalId} LIMIT 1`)) as unknown as unknown[];
      if (!before) {
        await this.events.write(
          tx,
          { userId: row!.userId, role: 'professional' },
          'profile_completed',
          {
            professional_id: professionalId,
            category_id: row!.primaryCategoryId,
            days_since_created: Math.max(
              0,
              Math.floor((Date.now() - row!.createdAt.getTime()) / 86_400_000),
            ),
            is_agent_created: false,
          },
        );
      }
    }
  }

  /** The proposals on an open re-review case (`{ field: { from, to } }`), else empty. */
  private async pendingChanges(
    professionalId: string,
    runner: Runner,
  ): Promise<Record<string, unknown>> {
    const c = await latestCase(runner, professionalId);
    if (!c || c.kind !== 're_review' || !OPEN_CASE_STATUSES.has(c.status)) return {};
    return c.proposedChanges ?? {};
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
      pending_changes: await this.pendingChanges(row.id, runner),
      own_projects: ownProjects,
      public: reason === null,
      public_reason: reason,
    };
  }
}

function to(body: SetCategories): CategorySet {
  return {
    primary_category_id: body.primary_category_id,
    additional_category_ids: [...body.additional_category_ids],
  };
}

/** The category keys a categories write changes, for `pro_profile_edited`. */
function categoryFields(
  primaryBefore: string,
  body: SetCategories,
): ServerEventProps<'pro_profile_edited'>['fields_changed'] {
  return body.primary_category_id === primaryBefore
    ? ['additional_categories']
    : ['primary_category', 'additional_categories'];
}
