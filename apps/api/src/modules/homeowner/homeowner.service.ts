import { Inject, Injectable } from '@nestjs/common';
import type { HomeownerProfile, UpdateHomeownerProfile } from '@tatva/contracts';
import { type DbHandle, schema } from '@tatva/db';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { SettingsService } from '../settings/settings.service';

type Runner = DbHandle['db'] | Tx;

/** `homeowner.budget_bands`: `[]` until the founder supplies bands (MVP-D-043). Codes or `{ code }` rows. */
const BudgetBands = z.array(z.union([z.string(), z.object({ code: z.string() }).loose()]));

/**
 * H-04 and A-09 (08 §2.2): the homeowner's own preferences. The locality is asked in context in
 * the native app (MVP-D-119), never an address. No audit (FND API "Audit no").
 */
@Injectable()
export class HomeownerService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly settings: SettingsService,
  ) {}

  async get(userId: string): Promise<HomeownerProfile> {
    const held = await this.db.db
      .select({ role: schema.userRoles.role })
      .from(schema.userRoles)
      .where(and(eq(schema.userRoles.userId, userId), eq(schema.userRoles.role, 'homeowner')));
    if (held.length === 0) throw new ApiError('ROLE_NOT_HELD');
    return this.read(userId, this.db.db);
  }

  async update(userId: string, body: UpdateHomeownerProfile): Promise<HomeownerProfile> {
    if (body.locality_id) {
      const [loc] = await this.db.db
        .select({ id: schema.localities.id })
        .from(schema.localities)
        .where(
          and(
            eq(schema.localities.id, body.locality_id),
            eq(schema.localities.active, true),
            eq(schema.localities.citySlug, 'gurugram'),
          ),
        );
      if (!loc) throw invalid('locality_id', 'inactive_or_unknown');
    }
    const interests = body.interest_category_ids ? [...new Set(body.interest_category_ids)] : null;
    if (interests && interests.length > 0) {
      const active = await this.db.db
        .select({ id: schema.categories.id })
        .from(schema.categories)
        .where(
          and(inArray(schema.categories.id, interests), eq(schema.categories.status, 'active')),
        );
      if (active.length !== interests.length) {
        const ok = new Set(active.map((c) => c.id));
        throw new ApiError('CATEGORY_INACTIVE', {
          category_ids: interests.filter((id) => !ok.has(id)),
        });
      }
    }
    if (typeof body.budget_band === 'string') {
      const bands = await this.settings.get('homeowner.budget_bands', BudgetBands);
      const codes = bands.map((b) => (typeof b === 'string' ? b : b.code));
      if (!codes.includes(body.budget_band)) throw invalid('budget_band', 'unknown_band');
    }

    const set: Partial<typeof schema.homeownerProfiles.$inferInsert> = {};
    if (body.locality_id !== undefined) set.localityId = body.locality_id;
    if (body.interest_category_ids !== undefined) set.interestCategoryIds = interests ?? [];
    if (body.stage !== undefined) set.stage = body.stage;
    if (body.home_type !== undefined) set.homeType = body.home_type;
    if (body.budget_band !== undefined) set.budgetBand = body.budget_band;

    return this.db.db.transaction(async (tx) => {
      await tx
        .insert(schema.homeownerProfiles)
        .values({ userId, ...set })
        .onConflictDoUpdate({
          target: schema.homeownerProfiles.userId,
          set: Object.keys(set).length > 0 ? set : { updatedAt: sql`now()` },
        });
      if (body.mark_onboarded) {
        await tx
          .update(schema.users)
          .set({ homeownerOnboardedAt: sql`coalesce(${schema.users.homeownerOnboardedAt}, now())` })
          .where(eq(schema.users.id, userId));
      }
      return this.read(userId, tx);
    });
  }

  private async read(userId: string, runner: Runner): Promise<HomeownerProfile> {
    const [row] = await runner
      .select({
        p: schema.homeownerProfiles,
        locality: {
          id: schema.localities.id,
          slug: schema.localities.slug,
          name: schema.localities.name,
        },
      })
      .from(schema.homeownerProfiles)
      .leftJoin(schema.localities, eq(schema.localities.id, schema.homeownerProfiles.localityId))
      .where(eq(schema.homeownerProfiles.userId, userId));
    const [user] = await runner
      .select({ at: schema.users.homeownerOnboardedAt })
      .from(schema.users)
      .where(eq(schema.users.id, userId));
    const bands = await this.settings.get('homeowner.budget_bands', BudgetBands);
    return {
      locality: row?.locality?.id ? row.locality : null,
      interest_category_ids: row?.p.interestCategoryIds ?? [],
      stage: row?.p.stage ?? null,
      home_type: row?.p.homeType ?? null,
      budget_band: row?.p.budgetBand ?? null,
      onboarded_at: user?.at?.toISOString() ?? null,
      budget_bands_available: bands.length > 0,
    };
  }
}

function invalid(field: string, rule: string) {
  return new ApiError('VALIDATION_FAILED', { fields: [{ field, rule }] });
}
