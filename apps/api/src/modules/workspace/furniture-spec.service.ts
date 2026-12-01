import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  INJECTION_RE,
  OUTPUT_COPIES,
  OUTPUT_HOOKS,
  stripPii,
  validateOutput,
  type AiRegistry,
  type JsonSchema,
} from '@tatva/ai';
import {
  AiProviderError,
  FURNITURE_PARAMETER_INFO,
  FURNITURE_REQUIRED_PARAMETERS,
  FURNITURE_SPECS_PER_PROJECT,
  FurnitureSpecModelOutput,
  FurnitureStoredMaterial,
  FurnitureStoredValue,
  type AiRunErrorCode,
  type FurnitureGivenValue,
  type FurnitureSpecCategory,
  type FurnitureSpecList,
  type FurnitureSpecMaterialView,
  type FurnitureSpecView,
  type StructuredRequest,
  type UpdateFurnitureSpec,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import {
  applyFurnitureValues,
  finishFurnitureSpec,
  FURNITURE_MATERIAL_PARTS,
  furnitureParameterCheck,
  type FurnitureAllowedMaterial,
} from '@tatva/design';
import type { Sql } from 'postgres';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { CapabilityOutputInvalid, CapabilityRun, estimateCall } from '../ai/call-capability';
import { AiGatewayService } from '../ai/gateway.service';
import { AI_REGISTRY } from '../ai/registry.token';
import { pgArray } from '../ai/sql-values';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { ownProject, type ProjectRow } from './workspace-sql';

/** One model call never waits longer than this (ESTIMATE, as the other inline Tatva AI steps). */
export const FURNITURE_SPEC_TIMEOUT_MS = 30_000;
/** Output cap (ESTIMATE): sixteen short values, six materials and a title. */
export const FURNITURE_SPEC_MAX_TOKENS = 1500;
/** Materials offered to the model (ESTIMATE; knowledge has 28 material cards today). */
const MAX_KNOWLEDGE_MATERIALS = 40;
const MAX_CATALOGUE_FINISHES = 20;

const json = <T>(v: unknown): T => (typeof v === 'string' ? (JSON.parse(v) as T) : (v as T));
const iso = (v: Date | string) => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

interface SpecRow {
  id: string;
  project_id: string;
  category: FurnitureSpecCategory;
  title: string;
  dims: unknown;
  construction: unknown;
  materials: unknown;
  version: number;
  created_at: Date | string;
  updated_at: Date | string;
}

const SPEC_COLUMNS = `s.id, s.project_id, s.category, s.title, s.dims, s.construction, s.materials,
  s.version, s.created_at, s.updated_at`;

/** Stored values that still parse (a row is never trusted blindly; a bad entry is skipped). */
function storedValues(v: unknown): FurnitureStoredValue[] {
  const arr = json<unknown>(v);
  if (!Array.isArray(arr)) return [];
  return arr.flatMap((x) => {
    const p = FurnitureStoredValue.safeParse(x);
    return p.success ? [p.data] : [];
  });
}

function storedMaterials(v: unknown): FurnitureStoredMaterial[] {
  const arr = json<unknown>(v);
  if (!Array.isArray(arr)) return [];
  return arr.flatMap((x) => {
    const p = FurnitureStoredMaterial.safeParse(x);
    return p.success ? [p.data] : [];
  });
}

/** The member's words as one line (no line can pose as one of the API's own lines). */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();

/**
 * AI3-09: furniture specs in a workspace project. Create makes one inline Tatva AI call
 * (`furniture_spec`, the board-brief and Improve pattern: gateway preflight, personal details
 * stripped, instruction-like words refused before any call, the capability's fair-use limit, one
 * `ai_runs` row with tokens and cost in paise). Code then decides every value, material, the
 * missing list and the status (`@tatva/design` furniture-spec). Read, edit and remove make no call.
 * Every route answers 404 while `features.furniture_spec` (which needs `ai_workspace`) is off, and
 * for a project or spec that is not the caller's.
 */
@Injectable()
export class FurnitureSpecService {
  private readonly log = new Logger('FurnitureSpec');

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(AI_REGISTRY) private readonly registry: AiRegistry,
    private readonly settings: SettingsService,
    private readonly features: FeatureFlagsService,
    private readonly gateway: AiGatewayService,
  ) {}

  /** 404 while the flag is off or for a project that is not the caller's (before any body check). */
  async assertProject(actor: UserActor, projectId: string): Promise<void> {
    await this.own(actor, projectId);
  }

  private async own(actor: UserActor, projectId: string): Promise<ProjectRow> {
    await this.features.assertOn('furniture_spec');
    const row = await ownProject(this.handle.sql, actor.userId, projectId);
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  private async row(projectId: string, specId: string): Promise<SpecRow> {
    const sql = this.handle.sql;
    const [r] = await sql<SpecRow[]>`
      SELECT ${sql.unsafe(SPEC_COLUMNS)} FROM furniture_specs s
       WHERE s.id = ${specId} AND s.project_id = ${projectId} AND s.deleted_at IS NULL`;
    if (!r) throw new ApiError('NOT_FOUND');
    return r;
  }

  async list(actor: UserActor, projectId: string): Promise<FurnitureSpecList> {
    await this.own(actor, projectId);
    const sql = this.handle.sql;
    const rows = await sql<SpecRow[]>`
      SELECT ${sql.unsafe(SPEC_COLUMNS)} FROM furniture_specs s
       WHERE s.project_id = ${projectId} AND s.deleted_at IS NULL
       ORDER BY s.created_at DESC, s.id LIMIT ${FURNITURE_SPECS_PER_PROJECT}`;
    return { items: await this.views(rows) };
  }

  async get(actor: UserActor, projectId: string, specId: string): Promise<FurnitureSpecView> {
    await this.own(actor, projectId);
    const [view] = await this.views([await this.row(projectId, specId)]);
    return view!;
  }

  async remove(actor: UserActor, projectId: string, specId: string): Promise<void> {
    await this.own(actor, projectId);
    await this.row(projectId, specId);
    await this.handle.sql`
      UPDATE furniture_specs SET deleted_at = now() WHERE id = ${specId} AND deleted_at IS NULL`;
  }

  /** A member's edit: values set are `specified`, null clears one. 409 on an old version. */
  async update(
    actor: UserActor,
    projectId: string,
    specId: string,
    body: UpdateFurnitureSpec,
  ): Promise<FurnitureSpecView> {
    await this.own(actor, projectId);
    const current = await this.row(projectId, specId);
    const required = FURNITURE_REQUIRED_PARAMETERS[current.category];
    const wrong = body.values.findIndex((v) => !required.includes(v.parameter));
    if (wrong >= 0)
      throw new ApiError('VALIDATION_FAILED', {
        fields: [{ path: `values.${wrong}.parameter`, rule: 'not_in_category' }],
      });
    const updates = body.values.map((v) => ({
      parameter: v.parameter,
      value: typeof v.value === 'string' ? stripPii(v.value).text.trim() || null : v.value,
    }));
    const next = applyFurnitureValues(
      current.category,
      [...storedValues(current.dims), ...storedValues(current.construction)],
      updates,
    );
    const sql = this.handle.sql;
    const [r] = await sql<SpecRow[]>`
      UPDATE furniture_specs s
         SET dims = ${JSON.stringify(next.dims)}::jsonb, construction = ${JSON.stringify(next.construction)}::jsonb,
             version = s.version + 1
       WHERE s.id = ${specId} AND s.deleted_at IS NULL AND s.version = ${body.version}
      RETURNING ${sql.unsafe(SPEC_COLUMNS)}`;
    if (!r) throw new ApiError('INVALID_STATE', { reason: 'version' });
    const [view] = await this.views([r]);
    return view!;
  }

  /** The materials Tatva may recommend: active knowledge cards and confirmed catalogue finishes. */
  private async allowedMaterials(): Promise<FurnitureAllowedMaterial[]> {
    const sql = this.handle.sql;
    const [knowledge, finishes] = await Promise.all([
      sql<{ id: string; key: string }[]>`
        SELECT DISTINCT ON (k.key) k.id, k.key FROM knowledge_items k
         WHERE k.kind = 'material' AND k.status = 'active'
         ORDER BY k.key, (k.region IS NULL) DESC, k.version DESC
         LIMIT ${MAX_KNOWLEDGE_MATERIALS}`,
      sql<{ id: string; slug: string }[]>`
        SELECT f.id, f.slug FROM catalogue_finishes f
         WHERE f.verification = 'manufacturer_confirmed' AND 'furniture' = ANY (f.surfaces)
         ORDER BY f.slug LIMIT ${MAX_CATALOGUE_FINISHES}`,
    ]);
    return [
      ...knowledge.map((k) => ({ source: 'knowledge' as const, ref_id: k.id, key: k.key })),
      ...finishes.map((f) => ({ source: 'catalogue' as const, ref_id: f.id, key: f.slug })),
    ];
  }

  /** `POST /workspace/projects/:id/furniture-specs`: one Tatva AI call, then code decides. */
  async create(
    actor: UserActor,
    projectId: string,
    body: { category: FurnitureSpecCategory; text: string; given: FurnitureGivenValue[] },
    now = new Date(),
  ): Promise<FurnitureSpecView> {
    const me = actor.userId;
    await this.own(actor, projectId);
    const sql = this.handle.sql;
    const [count] = await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM furniture_specs
       WHERE project_id = ${projectId} AND deleted_at IS NULL`;
    if ((count?.n ?? 0) >= FURNITURE_SPECS_PER_PROJECT) throw new ApiError('LIMIT_REACHED');

    const { route, consentVersion } = await this.gateway.preflight(actor, 'furniture_spec');
    const words = oneLine(stripPii(body.text).text).slice(0, 600);
    const given: FurnitureGivenValue[] = body.given.map((g) =>
      typeof g.value === 'string'
        ? { parameter: g.parameter, value: oneLine(stripPii(g.value).text).slice(0, 120) }
        : g,
    );
    const typedWords = given.map((g) => (typeof g.value === 'string' ? g.value : '')).join(' ');
    if (INJECTION_RE.test(words) || INJECTION_RE.test(typedWords))
      throw new ApiError('AI_POLICY_BLOCKED', { reason: 'injection' });
    await this.gateway.assertWithinLimits(me, 'furniture_spec', now);

    const [routes, providers] = await Promise.all([
      this.settings.get(SETTING.aiRoutes.key, SETTING.aiRoutes.schema),
      this.settings.get(SETTING.aiProviders.key, SETTING.aiProviders.schema),
    ]);
    let resolved;
    try {
      resolved = this.registry.resolve('furniture_spec', routes, providers);
    } catch {
      throw new ApiError('AI_DISABLED', { reason: 'no_adapter' });
    }
    // Only the active row runs (seed 106 stores p1 inactive): staff switch it on.
    const [prompt] = await sql<
      { version: string; system: string; template: string; schema: unknown }[]
    >`SELECT version, system, template, schema FROM ai_prompts
       WHERE capability = 'furniture_spec' AND active
       ORDER BY created_at DESC LIMIT 1`;
    if (!prompt) throw new ApiError('AI_DISABLED', { reason: 'not_set_up' });
    const schema = json<JsonSchema>(prompt.schema);

    const category = body.category;
    const allowed = await this.allowedMaterials();
    const lines = [
      prompt.template,
      `Category: ${category}`,
      `Parameters: ${FURNITURE_REQUIRED_PARAMETERS[category]
        .map((p) => `${p} (${FURNITURE_PARAMETER_INFO[p].unit})`)
        .join(', ')}`,
      `Parts: ${FURNITURE_MATERIAL_PARTS[category].join(', ')}`,
      `Materials you may name: ${allowed.map((m) => m.key).join(', ')}`,
      `Member values: ${given.map((g) => `${g.parameter} = ${String(g.value)}`).join('; ') || 'none'}`,
      `Member words: ${words || 'none'}`,
    ];
    const req: StructuredRequest = {
      capability: 'furniture_spec',
      model_id: resolved.modelId,
      prompt_version: prompt.version,
      system: prompt.system,
      user_text: lines.join('\n').slice(0, 8000),
      images: [],
      schema,
      max_output_tokens: FURNITURE_SPEC_MAX_TOKENS,
    };
    const params = { kind: 'furniture_spec', project_id: projectId, category };
    const hash = AiGatewayService.inputHash([], params, `${words}\n${JSON.stringify(given)}`);

    const started = Date.now();
    const run = await CapabilityRun.start(
      { sql, gateway: this.gateway, settings: this.settings },
      {
        userId: me,
        capability: 'furniture_spec',
        promptVersion: prompt.version,
        inputHash: hash,
        consentVersion,
        route,
        estimatePaise: estimateCall(resolved, 'generateText', req),
        params,
      },
    );
    let status: 'done' | 'failed' | 'blocked_policy' = 'done';
    let errorCode: AiRunErrorCode | null = null;
    let output: FurnitureSpecModelOutput | null = null;
    let usage = { tokens_in: 0, tokens_out: 0 };
    let cost = 0;
    let answered = { provider: route.primary, model_id: route.model_id, region: route.region };
    let answeredModel: string | null = null;
    const copy = OUTPUT_COPIES.furniture_spec ?? ((o: unknown) => o);
    try {
      try {
        const res = await run.call({
          resolved,
          op: 'generateText',
          req,
          timeoutMs: FURNITURE_SPEC_TIMEOUT_MS,
          timeoutMessage: 'furniture_spec_timeout',
          // A text value that carries a size is emptied first (the member's "8 mm dowels" must not
          // block the answer), then the stored schema and the shared checks, then the contract.
          validate: (raw) => {
            const copied = copy(raw, params);
            const verdict = validateOutput(copied, schema);
            if (!verdict.ok) throw new Error(verdict.error_code);
            return FurnitureSpecModelOutput.parse(copied);
          },
        });
        cost += res.cost_paise;
        usage = res.usage;
        answered = { provider: res.provider, model_id: res.model_id, region: res.region };
        answeredModel = res.answered_model;
        const issues = OUTPUT_HOOKS.furniture_spec?.(res.output, params) ?? [];
        if (issues.length > 0 || res.output.flags.injection_suspected) {
          status = 'blocked_policy';
          errorCode = 'POLICY_BLOCKED';
        } else {
          output = res.output;
        }
      } catch (err) {
        if (err instanceof CapabilityOutputInvalid) {
          status = 'blocked_policy';
          errorCode = 'POLICY_BLOCKED';
          usage = err.answer.usage;
          cost += err.answer.cost_paise;
          answered = {
            provider: err.answer.provider,
            model_id: err.answer.model_id,
            region: err.answer.region,
          };
        } else {
          status = 'failed';
          errorCode =
            err instanceof AiProviderError && err.kind === 'timeout'
              ? 'TIMED_OUT'
              : err instanceof AiProviderError && err.kind === 'policy'
                ? 'POLICY_BLOCKED'
                : err instanceof AiProviderError && err.kind === 'malformed'
                  ? 'EMPTY_OUTPUT'
                  : 'PROVIDER_UNAVAILABLE';
        }
      }

      const finished = output
        ? finishFurnitureSpec({
            category,
            memberText: [words, typedWords].join(' '),
            given,
            output,
            allowedMaterials: allowed,
          })
        : null;
      if (finished && (finished.dropped.values || finished.dropped.materials))
        this.log.log(
          `furniture spec: dropped ${finished.dropped.values} value(s), ${finished.dropped.materials} material(s)`,
        );

      const specRow = await sql.begin(async (tx) => {
        const t = tx as unknown as Sql;
        const runId = await run.finish(t, {
          status,
          ...answered,
          answered_model: answeredModel,
          params,
          output,
          tokens_in: usage.tokens_in,
          tokens_out: usage.tokens_out,
          cost_paise: status === 'failed' && usage.tokens_in === 0 ? 0 : cost,
          error_code: errorCode,
          started,
        });
        if (!finished) return null;
        await t`INSERT INTO ai_run_outputs (run_id, variant_index) VALUES (${runId}, 0)`;
        await this.countUse(t, me, now);
        const [r] = await t<SpecRow[]>`
          INSERT INTO furniture_specs (owner_id, project_id, category, title, brief, dims,
                                       construction, materials, run_id)
          VALUES (${me}, ${projectId}, ${category}, ${finished.title}, ${words},
                  ${JSON.stringify(finished.dims)}::jsonb, ${JSON.stringify(finished.construction)}::jsonb,
                  ${JSON.stringify(finished.materials)}::jsonb, ${runId})
          RETURNING ${t.unsafe(SPEC_COLUMNS.replace(/s\./g, ''))}`;
        return r!;
      });
      if (!specRow) {
        if (status === 'blocked_policy')
          throw new ApiError('AI_POLICY_BLOCKED', { reason: 'content' });
        throw new ApiError('AI_DISABLED', { reason: 'provider_unavailable' });
      }
      const [view] = await this.views([specRow]);
      return view!;
    } finally {
      await run.settle();
    }
  }

  private async countUse(tx: Sql, me: string, now: Date) {
    const limits = await this.settings.getOptional(SETTING.aiLimits.key, SETTING.aiLimits.schema);
    const periodMs = (limits?.furniture_spec?.period_days ?? 7) * 86_400_000;
    const periodStart = new Date(Math.floor(now.getTime() / periodMs) * periodMs)
      .toISOString()
      .slice(0, 10);
    await tx`
      INSERT INTO ai_usage (user_id, capability, period_start, count)
      VALUES (${me}, 'furniture_spec', ${periodStart}::date, 1)
      ON CONFLICT (user_id, capability, period_start) DO UPDATE SET count = ai_usage.count + 1`;
  }

  /** Code's view: values with their rules, the missing list, named materials, status. */
  private async views(rows: readonly SpecRow[]): Promise<FurnitureSpecView[]> {
    const sql = this.handle.sql;
    const mats = rows.map((r) => storedMaterials(r.materials));
    const kIds = [
      ...new Set(
        mats
          .flat()
          .filter((m) => m.source === 'knowledge')
          .map((m) => m.ref_id),
      ),
    ];
    const cIds = [
      ...new Set(
        mats
          .flat()
          .filter((m) => m.source === 'catalogue')
          .map((m) => m.ref_id),
      ),
    ];
    const [knowledge, finishes] = await Promise.all([
      kIds.length
        ? sql<{ id: string; title: string; body: string }[]>`
            SELECT id, title, body FROM knowledge_items
             WHERE id = ANY (${pgArray(kIds)}::uuid[]) AND status = 'active'`
        : Promise.resolve([]),
      cIds.length
        ? sql<{ id: string; label: string }[]>`
            SELECT id, label FROM catalogue_finishes
             WHERE id = ANY (${pgArray(cIds)}::uuid[]) AND verification = 'manufacturer_confirmed'`
        : Promise.resolve([]),
    ]);
    const kById = new Map(knowledge.map((k) => [k.id, k]));
    const cById = new Map(finishes.map((c) => [c.id, c]));
    return rows.map((r, i) => {
      const check = furnitureParameterCheck({
        category: r.category,
        values: [...storedValues(r.dims), ...storedValues(r.construction)],
      });
      // A material whose source row is no longer active (or confirmed) is not shown.
      const materials = mats[i]!.flatMap((m): FurnitureSpecMaterialView[] => {
        if (m.source === 'knowledge') {
          const k = kById.get(m.ref_id);
          return k ? [{ ...m, name: k.title.slice(0, 120), note: k.body.slice(0, 240) }] : [];
        }
        const c = cById.get(m.ref_id);
        return c ? [{ ...m, name: c.label.slice(0, 120), note: null }] : [];
      });
      return {
        id: r.id,
        project_id: r.project_id,
        category: r.category,
        title: r.title,
        version: Number(r.version),
        values: check.values,
        missing: check.missing,
        materials,
        structure: { state: 'needs_test_data' as const },
        design_status: check.design_status,
        created_at: iso(r.created_at),
        updated_at: iso(r.updated_at),
      };
    });
  }
}
