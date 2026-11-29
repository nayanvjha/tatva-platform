import { createHash } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import type { Sql } from 'postgres';
import {
  AI_ACTIVE_STATUSES,
  AiCapabilityLive,
  type AiCapabilityStatus,
  type AiCapabilitiesSetting,
  type AiCapability,
  type AiRoute,
  type AiStatus,
  type ImageEditRequest,
  type StructuredRequest,
} from '@tatva/contracts';
import {
  type AiRegistry,
  adapterAllowedFor,
  aiAdapterNames,
  dataLeavesIndia,
  effectiveRoute,
  stripPii,
  stripPiiDeep,
  type AiUse,
  setInrPerUsd,
} from '@tatva/ai';
import { type DbHandle } from '@tatva/db';
import { AI_RUN_JOB, type AiRunData } from '@tatva/storage';
import { currentRequestId } from '../../common/request-context';
import type { Queue } from 'bullmq';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ENV, type Env } from '../../config/env';
import { AI_JOBS, DB } from '../../infra/infra.module';
import { LegalNoticesService } from '../me/legal-notices.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { CreditsService } from '../credits/credits.service';
import { libraryAiRefusals } from './library-guard';
import { AI_REGISTRY } from './registry.token';
import { iso, pgArray } from './sql-values';

/** Dedupe window: the same user, capability and inputs within 10 minutes replays the run (21/04 section 6.2). */
export const DEDUPE_WINDOW_MS = 10 * 60 * 1000;

/** ARD 03A (D-ARD-06): the cross-capability cap when `ai.max_active_runs_per_user` is absent. */
export const DEFAULT_MAX_ACTIVE_RUNS = 3;

export interface CreateRunInput {
  capability: AiCapability;
  /** `ai_input` (or other own) file ids the run reads; their sha256s go into the input hash. */
  inputFileIds: string[];
  /**
   * EC-010 (D-EC-1002): catalogue product photos sent beside the member's inputs, at most three.
   * Not the member's files, so never in `inputFileIds`. The caller has checked each against the
   * catalogue rule (permission in force that allows changes); the worker checks again before the
   * call. Their sha256s go into the input hash too.
   */
  referenceFileIds?: string[];
  /**
   * ARD 08: member inspiration pictures (at most three), checked separately from the catalogue path:
   * the actor's own `ai_reference` file, clean, not deleted, with a sha256 and a live
   * `workspace_references` row in `memberReferencesProjectId`. Stored in `params.member_references`,
   * so the dedupe hash includes them.
   */
  memberReferences?: { file_id: string; role: string }[];
  memberReferencesProjectId?: string;
  /** Structured choices (style, keep list, intensity, answers). PII is stripped before storage. */
  params?: Record<string, unknown>;
  /** Free text the person typed (notes, brief answers). PII is stripped before storage. */
  userText?: string;
  parentRunId?: string;
  priority?: 'interactive' | 'background';
  /**
   * TC-15 (D-EV-06): what the run does with its inputs. `features` (the default) is an AI
   * capability; `training` is refused always (no training pipeline exists).
   */
  use?: AiUse;
  /**
   * ARD 03C (debt 4): a nonce the caller makes. It joins the hashed params, so a new nonce is a new
   * run inside the dedupe window; it is stored in `ai_runs.nonce`. Callers without one keep the
   * 10 minute replay.
   */
  nonce?: string;
  /** ARD 03C: the requested seed, stored in `ai_runs.seed` (J-30 reads `params.seed`). */
  seed?: number | null;
  /**
   * ARD 03C: the `workspace_specs` row this run was compiled from. Stored in `ai_runs.spec_id` and
   * `params.spec_id` but kept out of the input hash, so the same settings still dedupe.
   */
  specId?: string;
  /** ARD 03C: sha256 of the compiled instruction (`ai_runs.instruction_hash`). */
  instructionHash?: string;
  /**
   * ARD 06: the prompt version the run is compiled from (`c2` for compiler 2 workspace runs, whose
   * fragments are read by version), instead of the active row.
   */
  promptVersion?: string;
  /** G-11 (0076): the spine project the run is made from (`ai_runs.project_id`). */
  projectId?: string | null;
  /** G-11: what the picture should not show; PII stripped before storage. */
  negativePrompt?: string | null;
  /** G-11: the member's `ai_mask` file for an edit (`ai_runs.mask_file_id`). */
  maskFileId?: string | null;
  /** ARD 09: the version a region edit starts from (`ai_runs.base_version_id`). */
  baseVersionId?: string;
}

/** ARD 03C (debt 5): capabilities whose runs are image edits, priced before the insert. */
const IMAGE_CAPABILITIES: ReadonlySet<AiCapability> = new Set<AiCapability>([
  'room_redesign',
  'room_edit',
  // G-11: priced and held against the envelope before the run exists, as edits are.
  'image_generate',
  'image_outpaint',
  'image_enhance',
  'image_upscale',
]);

/** W0.02 (A19): one lock for every member's run creation, so the envelope check and the insert are one step. */
const ENVELOPE_LOCK = 'ai_envelope';
/** W0.02 (A19): a representative image size for pricing a text run's photos (no file is read). */
const ESTIMATE_IMAGE_SIDE = 1568;
/** W0.02 (A19): capabilities that are neither priced edits nor text (segmentation stays unpriced). */
const UNPRICED_CAPABILITIES: ReadonlySet<AiCapability> = new Set<AiCapability>(['room_segment']);

/** The connection the month spend is read on: the pool, or the insert transaction under the lock. */
type SpendRunner = <T extends readonly object[]>(
  strings: TemplateStringsArray,
  ...values: unknown[]
) => Promise<T>;

export interface CreateRunResult {
  runId: string;
  replayed: boolean;
}

interface ConsentHolding {
  givenAt: Date | null;
  noticeId: string | null;
  noticeVersion: string | null;
  current: boolean;
}

/**
 * The one door for every AI run (MB-8 T08, prompt 09 section 7). Owns consent, the flag, the kill
 * switch, paused capabilities, the active-run rule, quota, dedupe, PII strip, `data_left_india`, the
 * cost estimate and the J-30 enqueue. Adapters never see any of this. MB-9's capability endpoints
 * call `createRun()`; MB-8 exposes no route that creates a run.
 *
 * Active-run rule (ARD 03A, D-ARD-06): one active run per member per capability (the database index
 * `ai_runs_one_active_per_cap_uq`, a 23505 here answers `AI_RUN_IN_PROGRESS` with
 * `reason: 'same_capability'`), and at most `ai.max_active_runs_per_user` active runs across
 * capabilities (default 3, `reason: 'max_active'`), counted under a per-member advisory lock in the
 * insert transaction so two requests cannot both pass the count. A reading and a redesign may now
 * run at the same time.
 *
 * Envelope (W0.02, A19 register 6): the run is priced before the transaction (settings and the
 * adapter's `estimate()`, no database), then inside the insert transaction one global advisory lock
 * (`ai_envelope`) is taken, the month spend with every reservation in flight is read on that
 * transaction, and the run is inserted with `reserved_paise` before the lock is released. Two members
 * at the cap cannot both pass. Text runs reserve their estimate as image runs do. The lock covers the
 * read and the insert only, never a provider call.
 */
@Injectable()
export class AiGatewayService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(AI_JOBS) private readonly queue: Queue,
    private readonly settings: SettingsService,
    private readonly notices: LegalNoticesService,
    @Inject(ENV) private readonly env: Env,
    @Optional() @Inject(AI_REGISTRY) private readonly registry?: AiRegistry,
    /** G-24: the credit check before a run (absent in older unit tests: no check). */
    @Optional() private readonly credits?: CreditsService,
  ) {}

  /**
   * D-EC-02 (EC-003): a route is set up only when its adapter may run here. The fake adapter runs in
   * local and test only, so on staging and production a capability that is ON but has no real
   * provider answers `AI_DISABLED` with reason `not_set_up`, and the app shows "Not set up yet".
   */
  setUp(route: AiRoute | undefined, capability?: AiCapability): boolean {
    return this.runnableRoute(route, capability) !== null;
  }

  /**
   * LIVE-02 (F-5): the route as it will run here: the primary when its adapter has a key, else a
   * fallback that has one (with the fallback's model). Null when neither can run. ARD 03B (D-ARD-09):
   * an adapter that may train on inputs is never set up for member photos. `providers`, when given,
   * also requires the adapter to be switched on in `ai.providers`.
   */
  runnableRoute(
    route: AiRoute | undefined,
    capability?: AiCapability,
    providers?: Record<string, { enabled: boolean } | undefined>,
  ): AiRoute | null {
    const here = aiAdapterNames(this.env.APP_ENV, this.env);
    return effectiveRoute(
      route,
      (name) =>
        here.includes(name) &&
        (capability === undefined || adapterAllowedFor(name, capability)) &&
        (providers === undefined || providers[name]?.enabled === true),
    );
  }

  /** 503 `AI_DISABLED` unless `features.ai` is on; used by every member AI route. */
  async assertEnabled(): Promise<void> {
    const flag = await this.settings.get(SETTING.aiFeatures.key, SETTING.aiFeatures.schema);
    if (!flag.enabled) throw new ApiError('AI_DISABLED');
  }

  /** `ai.capabilities` (seed 020, D-TB-10); a missing row means every capability is off. */
  private async capabilitiesOn(): Promise<AiCapabilitiesSetting | undefined> {
    return this.settings.getOptional(SETTING.aiCapabilities.key, SETTING.aiCapabilities.schema);
  }

  /**
   * The refusal order shared by `createRun` and the intake check (D-TB-21): flag, capability switch,
   * kill switch, paused capability, route and adapter, consent. Returns the route and the consent.
   */
  async preflight(
    actor: UserActor,
    capability: AiCapability,
  ): Promise<{ route: AiRoute; consentVersion: string }> {
    await this.assertEnabled();
    // G-24 (TD-22): every estimate converts at the rate in settings.
    const fx = await this.settings
      .getOptional(SETTING.aiFx.key, SETTING.aiFx.schema)
      .catch(() => undefined);
    setInrPerUsd(fx?.inr_per_usd);
    const caps = (await this.capabilitiesOn()) as Record<string, boolean> | undefined;
    if (!caps?.[capability]) throw new ApiError('AI_DISABLED', { reason: 'capability_off' });
    const [kill, paused, routes, providers] = await Promise.all([
      this.settings.get(SETTING.aiKillSwitch.key, SETTING.aiKillSwitch.schema),
      this.settings.get(SETTING.aiPaused.key, SETTING.aiPaused.schema),
      this.settings.get(SETTING.aiRoutes.key, SETTING.aiRoutes.schema),
      this.settings.get(SETTING.aiProviders.key, SETTING.aiProviders.schema),
    ]);
    if (kill || paused.includes(capability))
      throw new ApiError('AI_DISABLED', { reason: kill ? 'paused' : 'capability_paused' });
    const stored = routes[capability];
    if (
      !stored ||
      !(
        providers[stored.primary]?.enabled ||
        (stored.fallback && providers[stored.fallback]?.enabled)
      )
    )
      throw new ApiError('AI_DISABLED', { reason: 'no_adapter' });
    // LIVE-02: a set-up, switched-on fallback serves when the primary has no key here.
    const route = this.runnableRoute(stored, capability, providers);
    if (!route) throw new ApiError('AI_DISABLED', { reason: 'not_set_up' });
    const consent = await this.consent(actor.userId);
    if (!consent.current || !consent.noticeVersion) throw new ApiError('AI_CONSENT_REQUIRED');
    return { route, consentVersion: consent.noticeVersion };
  }

  /** The current AI consent of a user: given minus later withdrawn, for the current notice version. */
  async consent(userId: string): Promise<ConsentHolding> {
    const notice = await this.notices.currentAi('en');
    const rows = await this.db.sql<
      { action: 'given' | 'withdrawn'; notice_id: string; created_at: string }[]
    >`
      SELECT c.action, c.notice_id, c.created_at
        FROM consents c JOIN legal_notices n ON n.id = c.notice_id
       WHERE c.user_id = ${userId} AND n.kind = 'ai_processing' AND 'ai_processing' = ANY (c.purposes)
       ORDER BY c.created_at DESC, c.id DESC LIMIT 1`;
    const last = rows[0];
    const held = last?.action === 'given';
    return {
      givenAt: held ? new Date(last.created_at) : null,
      noticeId: notice?.id ?? null,
      noticeVersion: notice?.version ?? null,
      current: Boolean(held && notice && last.notice_id === notice.id),
    };
  }

  /**
   * One capability's status for a member, as `GET /ai/status` computes it for the live four (TB-11,
   * D-TB-103): on only when `features.ai`, its switch and its route are all on and it is not paused;
   * `remaining` only while `ai.limits` holds an entry for it.
   */
  async capabilityStatus(actor: UserActor, capability: AiCapability): Promise<AiCapabilityStatus> {
    const [flag, kill, paused, routes, limits, caps] = await Promise.all([
      this.settings.get(SETTING.aiFeatures.key, SETTING.aiFeatures.schema),
      this.settings.get(SETTING.aiKillSwitch.key, SETTING.aiKillSwitch.schema),
      this.settings.get(SETTING.aiPaused.key, SETTING.aiPaused.schema),
      this.settings.get(SETTING.aiRoutes.key, SETTING.aiRoutes.schema),
      this.settings.getOptional(SETTING.aiLimits.key, SETTING.aiLimits.schema),
      this.capabilitiesOn(),
    ]);
    const on = (caps as Record<string, boolean | undefined> | undefined)?.[capability] === true;
    const entry: AiCapabilityStatus = {
      enabled:
        flag.enabled &&
        on &&
        !kill &&
        !paused.includes(capability) &&
        this.setUp(routes[capability]),
    };
    const limit = limits?.[capability];
    if (limit) {
      const used = await this.usedInPeriod(actor.userId, capability, limit.period_days);
      entry.remaining = Math.max(0, limit.count - used.count);
      entry.reset_at = used.resetAt.toISOString();
      entry.warn_at = limit.warn_at;
    }
    return entry;
  }

  /** GET /ai/status (21/08 C.3). `remaining` appears only while `ai.limits` exists (OD-08). */
  async status(actor: UserActor): Promise<AiStatus> {
    const [flag, kill, paused, routes, limits, envelope, caps] = await Promise.all([
      this.settings.get(SETTING.aiFeatures.key, SETTING.aiFeatures.schema),
      this.settings.get(SETTING.aiKillSwitch.key, SETTING.aiKillSwitch.schema),
      this.settings.get(SETTING.aiPaused.key, SETTING.aiPaused.schema),
      this.settings.get(SETTING.aiRoutes.key, SETTING.aiRoutes.schema),
      this.settings.getOptional(SETTING.aiLimits.key, SETTING.aiLimits.schema),
      this.settings.getOptional(SETTING.aiEnvelope.key, SETTING.aiEnvelope.schema),
      this.capabilitiesOn(),
    ]);
    const consent = await this.consent(actor.userId);
    const active = await this.db.sql<{ id: string }[]>`
      SELECT id FROM ai_runs WHERE user_id = ${actor.userId} AND status = ANY (${pgArray([...AI_ACTIVE_STATUSES])}::ai_run_status[])
       LIMIT 1`;
    const capabilities: AiStatus['capabilities'] = {};
    for (const c of AiCapabilityLive.options) {
      const entry: AiStatus['capabilities'][typeof c] = {
        enabled:
          flag.enabled && Boolean(caps?.[c]) && !paused.includes(c) && this.setUp(routes[c], c),
      };
      const limit = limits?.[c];
      if (limit) {
        const used = await this.usedInPeriod(actor.userId, c, limit.period_days);
        entry.remaining = Math.max(0, limit.count - used.count);
        entry.reset_at = used.resetAt.toISOString();
        entry.warn_at = limit.warn_at;
      }
      capabilities[c] = entry;
    }
    // ARD 03B: regions of the member capabilities only; engine routes seeded ahead of their screens
    // (seed 055) are not shown until their capability is live.
    const regions = [
      ...new Set(AiCapabilityLive.options.flatMap((c) => (routes[c] ? [routes[c].region] : []))),
    ].sort();
    return {
      enabled: flag.enabled,
      paused: kill || (await this.envelopeReached(envelope)),
      consent: {
        required: !consent.current,
        given_at: consent.givenAt ? iso(consent.givenAt) : null,
        notice_id: consent.noticeId,
        notice_version: consent.noticeVersion,
      },
      active_run_id: active[0]?.id ?? null,
      capabilities,
      data_processing_regions: regions,
    };
  }

  /** Usage in the current period (periods are aligned to the Unix epoch in whole days). */
  async usedInPeriod(
    userId: string,
    capability: AiCapability,
    periodDays: number,
    now = new Date(),
  ) {
    const dayMs = 86_400_000;
    const periodMs = periodDays * dayMs;
    const start = new Date(Math.floor(now.getTime() / periodMs) * periodMs);
    const rows = await this.db.sql<{ count: number }[]>`
      SELECT count FROM ai_usage WHERE user_id = ${userId} AND capability = ${capability}::ai_capability
         AND period_start = ${start.toISOString().slice(0, 10)}::date`;
    return {
      count: Number(rows[0]?.count ?? 0),
      periodStart: start,
      resetAt: new Date(start.getTime() + periodMs),
    };
  }

  /** `input_hash = sha256(sorted input sha256s + canonical JSON of params and text)` (prompt 09 section 7). */
  static inputHash(fileShas: string[], params: Record<string, unknown>, userText: string): string {
    const canonical = (v: unknown): unknown =>
      Array.isArray(v)
        ? v.map(canonical)
        : v && typeof v === 'object'
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, canonical((v as Record<string, unknown>)[k])]),
            )
          : v;
    return createHash('sha256')
      .update(JSON.stringify({ f: [...fileShas].sort(), p: canonical(params), t: userText }))
      .digest('hex');
  }

  /**
   * Creates a run or replays the existing one (MB-8 T08). Refusal order: flag, kill switch, paused
   * capability, route, consent, the licence and training rule (TC-15), input files, dedupe replay,
   * one active run, quota, envelope.
   */
  async createRun(
    actor: UserActor,
    input: CreateRunInput,
    now = new Date(),
  ): Promise<CreateRunResult> {
    const { route, consentVersion } = await this.preflight(actor, input.capability);
    // TC-15 (D-EV-06): the licence decides before anything else reads an input. Training is refused
    // always; a library asset whose licence does not allow AI features never reaches a capability.
    const use = input.use ?? 'features';
    if (use === 'training') throw new ApiError('AI_INPUT_NOT_ALLOWED', { reason: 'training' });
    if ((await libraryAiRefusals(this.db, input.inputFileIds, use)).size > 0) {
      throw new ApiError('AI_INPUT_NOT_ALLOWED', { reason: 'licence' });
    }
    const files = input.inputFileIds.length
      ? await this.db.sql<{ id: string; sha256: string | null }[]>`
          SELECT id, sha256 FROM files
           WHERE id = ANY (${pgArray(input.inputFileIds)}::uuid[]) AND owner_user_id = ${actor.userId}
             AND deleted_at IS NULL AND scan_status = 'clean'`
      : [];
    if (files.length !== new Set(input.inputFileIds).size || files.some((f) => !f.sha256)) {
      throw new ApiError('NOT_FOUND');
    }
    const refIds = input.referenceFileIds ?? [];
    if ((await libraryAiRefusals(this.db, refIds, use)).size > 0) {
      throw new ApiError('AI_INPUT_NOT_ALLOWED', { reason: 'licence' });
    }
    const refs = refIds.length
      ? await this.db.sql<{ id: string; sha256: string | null }[]>`
          SELECT id, sha256 FROM files
           WHERE id = ANY (${pgArray(refIds)}::uuid[]) AND deleted_at IS NULL
             AND scan_status = 'clean'`
      : [];
    if (refIds.length > 3 || refs.length !== new Set(refIds).size || refs.some((f) => !f.sha256)) {
      throw new ApiError('NOT_FOUND');
    }
    const refShas = refIds.map((r) => refs.find((f) => f.id === r)!.sha256!);
    const members = input.memberReferences ?? [];
    const memberShas = await this.checkMemberReferences(
      actor.userId,
      members,
      input.memberReferencesProjectId,
      use,
    );

    const params = {
      ...stripPiiDeep(input.params ?? {}),
      ...(members.length
        ? { member_references: members.map((m) => ({ file_id: m.file_id, role: m.role })) }
        : {}),
    };
    const userText = stripPii(input.userText ?? '').text;
    const negative = input.negativePrompt
      ? stripPii(input.negativePrompt).text.slice(0, 1000)
      : null;
    // ARD 03C (debt 4): the nonce joins the hashed params; the spec id never does.
    const hash = AiGatewayService.inputHash(
      [
        ...files.map((f) => f.sha256!),
        ...refShas.map((h) => `ref:${h}`),
        ...memberShas.map((h, i) => `mref:${h}:${members[i]!.role}`),
      ],
      input.nonce ? { ...params, nonce: input.nonce } : params,
      userText,
    );

    const recent = await this.recentRun(actor.userId, input.capability, hash, now);
    if (recent) return { runId: recent.id, replayed: true };

    await this.assertWithinLimits(actor.userId, input.capability, now);
    // ARD 03C (debt 5): price the run before it exists; W0.02 (A19): the hold is checked and written
    // inside the insert transaction below, under the global envelope lock.
    const priced = await this.priceRun({ ...input, userText });

    const maxActive =
      (await this.settings.getOptional(
        SETTING.aiMaxActiveRuns.key,
        SETTING.aiMaxActiveRuns.schema,
      )) ?? DEFAULT_MAX_ACTIVE_RUNS;
    const promptVersion = input.promptVersion ?? (await this.promptVersion(input.capability));
    let runId: string;
    try {
      runId = await this.db.sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${`ai_active:${actor.userId}`}))`;
        const [active] = await tx<{ n: number }[]>`
          SELECT count(*)::int AS n FROM ai_runs
           WHERE user_id = ${actor.userId} AND status IN ('queued', 'running', 'partial')`;
        if ((active?.n ?? 0) >= maxActive) {
          throw new ApiError('AI_RUN_IN_PROGRESS', { reason: 'max_active', limit: maxActive });
        }
        // G-24: with credits on, a priced run is refused when the available balance is short; the
        // price shown now is stored on the run and is what the worker charges when it finishes.
        const creditPrice = this.credits
          ? await this.credits.checkForRun(tx, actor.userId, input.capability)
          : null;
        // W0.02 (A19): one lock across all members, then the spend read and the insert on this
        // transaction, so no two runs can both fit the last of the envelope.
        await tx`SELECT pg_advisory_xact_lock(hashtext(${ENVELOPE_LOCK}))`;
        const reserved = await this.holdEnvelope(priced, now, tx as unknown as SpendRunner);
        const [row] = await tx<{ id: string }[]>`
        INSERT INTO ai_runs (user_id, capability, parent_run_id, provider, model_id, region, prompt_version,
                             input_hash, input_file_ids, reference_file_ids, params, progress, consent_version,
                             data_left_india, nonce, seed, spec_id, instruction_hash, reserved_paise,
                             project_id, negative_prompt, mask_file_id, base_version_id, credit_price)
        VALUES (${actor.userId}, ${input.capability}::ai_capability, ${input.parentRunId ?? null}, ${route.primary},
                ${route.model_id}, ${route.region}, ${promptVersion}, ${hash},
                ${pgArray(input.inputFileIds)}::uuid[], ${pgArray(refIds)}::uuid[], ${JSON.stringify({ ...params, ...(input.specId ? { spec_id: input.specId } : {}), ...(userText ? { user_text: userText } : {}) })}::jsonb,
                ${JSON.stringify({ stage: 'queued' })}::jsonb, ${consentVersion}, ${dataLeavesIndia(route.region)},
                ${input.nonce ?? null}, ${input.seed ?? null}, ${input.specId ?? null},
                ${input.instructionHash ?? null}, ${reserved},
                ${input.projectId ?? null}, ${negative}, ${input.maskFileId ?? null}, ${input.baseVersionId ?? null},
                ${creditPrice})
        RETURNING id`;
        return row!.id;
      });
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        // RR-9: a double press of the same request (same hash) that lost the race replays the run
        // the first press just made, instead of answering 409.
        const same = await this.recentRun(actor.userId, input.capability, hash, now);
        if (same) return { runId: same.id, replayed: true };
        throw new ApiError('AI_RUN_IN_PROGRESS', {
          reason: 'same_capability',
          capability: input.capability,
        });
      }
      throw err;
    }
    // ARD 13 (D-ARD-20): the request id travels to the worker's logs, Sentry scope and run events.
    const requestId = currentRequestId();
    await this.queue.add(
      AI_RUN_JOB,
      { runId, ...(requestId ? { requestId } : {}) } satisfies AiRunData,
      {
        jobId: `j30-${runId}`,
        priority: input.priority === 'background' ? 10 : 1,
      },
    );
    return { runId, replayed: false };
  }

  /**
   * ARD 08: the member reference path (never the catalogue rule): each file is the actor's own
   * `ai_reference`, clean, not deleted, with a sha256, and a live `workspace_references` row in the
   * project points at it. The licence and training rule apply as for inputs. 404 on any miss.
   */
  private async checkMemberReferences(
    userId: string,
    members: { file_id: string; role: string }[],
    projectId: string | undefined,
    use: AiUse,
  ): Promise<string[]> {
    if (members.length === 0) return [];
    const ids = members.map((m) => m.file_id);
    if (members.length > 3 || !projectId || new Set(ids).size !== ids.length) {
      throw new ApiError('NOT_FOUND');
    }
    if ((await libraryAiRefusals(this.db, ids, use)).size > 0) {
      throw new ApiError('AI_INPUT_NOT_ALLOWED', { reason: 'licence' });
    }
    const rows = await this.db.sql<{ id: string; sha256: string | null }[]>`
      SELECT f.id, f.sha256 FROM files f
       WHERE f.id = ANY (${pgArray(ids)}::uuid[]) AND f.owner_user_id = ${userId}
         AND f.purpose = 'ai_reference' AND f.scan_status = 'clean' AND f.deleted_at IS NULL
         AND EXISTS (SELECT 1 FROM workspace_references w
                      WHERE w.file_id = f.id AND w.project_id = ${projectId}
                        AND w.user_id = ${userId} AND w.deleted_at IS NULL)`;
    if (rows.length !== ids.length || rows.some((r) => !r.sha256)) throw new ApiError('NOT_FOUND');
    return ids.map((i) => rows.find((r) => r.id === i)!.sha256!);
  }

  /**
   * The newest run of the same user, capability and input hash inside the dedupe window (21/04
   * section 6.2). Shared by `createRun` and the inline Studio runs (DS-042, D-DS-205).
   */
  async recentRun(
    userId: string,
    capability: AiCapability,
    hash: string,
    now = new Date(),
  ): Promise<{ id: string; status: string; output: unknown } | undefined> {
    const since = new Date(now.getTime() - DEDUPE_WINDOW_MS);
    const rows = await this.db.sql<{ id: string; status: string; output: unknown }[]>`
      SELECT id, status::text AS status, output FROM ai_runs
       WHERE user_id = ${userId} AND capability = ${capability}::ai_capability
         AND input_hash = ${hash} AND created_at > ${since.toISOString()}::timestamptz AND deleted_at IS NULL
       ORDER BY created_at DESC LIMIT 1`;
    return rows[0];
  }

  /**
   * The per-member quota (`ai.limits`, 429 `AI_LIMIT_REACHED` with `reset_at`) and then the monthly
   * envelope (503 `AI_DISABLED` paused), in that order. Shared by `createRun` and the inline Studio
   * runs (DS-042, D-DS-205); `createRun` behaves exactly as before.
   */
  async assertWithinLimits(userId: string, capability: AiCapability, now = new Date()) {
    const [limits, envelope] = await Promise.all([
      this.settings.getOptional(SETTING.aiLimits.key, SETTING.aiLimits.schema),
      this.settings.getOptional(SETTING.aiEnvelope.key, SETTING.aiEnvelope.schema),
    ]);
    const limit = limits?.[capability];
    if (limit) {
      const used = await this.usedInPeriod(userId, capability, limit.period_days, now);
      if (used.count >= limit.count)
        throw new ApiError('AI_LIMIT_REACHED', { reset_at: used.resetAt.toISOString() });
    }
    if (await this.envelopeReached(envelope, now))
      throw new ApiError('AI_DISABLED', { reason: 'paused' });
  }

  /** The active prompt only; a newer inactive row (seed 020 `p1`) is never picked (D-TB-15). */
  async promptVersion(capability: AiCapability): Promise<string> {
    const rows = await this.db.sql<{ version: string }[]>`
      SELECT version FROM ai_prompts WHERE capability = ${capability}::ai_capability AND active
       LIMIT 1`;
    return rows[0]?.version ?? '0.0.0-skeleton';
  }

  /**
   * The month's spend in paise over `created_at` (21/04 section 9), plus what runs still in flight
   * have reserved (ARD 03C, debt 5): J-30 and J-42 set `reserved_paise` to 0 when a run ends.
   * ARD 12: plus the month's eval runs (`ai_eval_runs.summary.cost_paise`), so a staging quality
   * evaluation spends from the same monthly cap as members (decision register, 25 Nov 2026).
   * LIVE-02 (F-3): a summary stored as a JSON string (staging row 4172ad2a) is parsed and counted,
   * unless an object row of the same group, capability and provider exists (4172ad2a is a duplicate
   * write of e0235bcf's round), so that round is not counted twice.
   * W0.05: `q` lets callCapability read inside its `ai_envelope` lock transaction.
   */
  async monthSpend(
    now = new Date(),
    runner: SpendRunner = this.db.sql as unknown as SpendRunner,
  ): Promise<number> {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const rows = await runner<{ s: string | null; r: string | null; e: string | null }[]>`
      SELECT (SELECT sum(cost_paise) FROM ai_runs WHERE created_at >= ${start.toISOString()}::timestamptz)::text AS s,
             (SELECT sum(reserved_paise) FROM ai_runs
               WHERE status = ANY (${pgArray([...AI_ACTIVE_STATUSES])}::ai_run_status[]))::text AS r,
             (SELECT ceil(sum((n.s->>'cost_paise')::numeric)) FROM (
                SELECT e.capability, e.provider, jsonb_typeof(e.summary) = 'string' AS was_text,
                       CASE WHEN jsonb_typeof(e.summary) = 'string' AND left(e.summary #>> '{}', 1) = '{'
                            THEN (e.summary #>> '{}')::jsonb ELSE e.summary END AS s
                  FROM ai_eval_runs e WHERE e.created_at >= ${start.toISOString()}::timestamptz) n
               WHERE jsonb_typeof(n.s->'cost_paise') = 'number'
                 AND NOT (n.was_text AND EXISTS (
                       SELECT 1 FROM ai_eval_runs o
                        WHERE jsonb_typeof(o.summary) = 'object' AND o.summary->>'group' = n.s->>'group'
                          AND o.capability = n.capability AND o.provider = n.provider)))::text AS e`;
    return Number(rows[0]?.s ?? 0) + Number(rows[0]?.r ?? 0) + Number(rows[0]?.e ?? 0);
  }

  /**
   * ARD 03C (debt 5): the estimate of a run from the adapter the route resolves to, refused with 503
   * `AI_DISABLED` `paused` when the month's spend, the reservations in flight and this estimate pass
   * `ai.envelope_paise_month`. Returns the paise to reserve (0 when no adapter applies). `runner` is
   * the connection the spend is read on; `createRun` passes its insert transaction, under the global
   * envelope lock (W0.02, A19).
   */
  async reserve(input: CreateRunInput, now = new Date(), runner?: SpendRunner): Promise<number> {
    return this.holdEnvelope(await this.priceRun(input), now, runner);
  }

  /**
   * The price of a run before it exists, with no database read. Image runs: the real concept count
   * and input count (`editImage`). W0.02 (A19): text runs too, from the member's text and a
   * representative size for each input photo, as an upper estimate with the worker's output limit
   * (`analyseImage` with photos, `generateText` without). Segmentation stays unpriced.
   */
  private async priceRun(
    input: CreateRunInput,
  ): Promise<{ estimate: number; envelope: number | undefined }> {
    if (!this.registry || UNPRICED_CAPABILITIES.has(input.capability))
      return { estimate: 0, envelope: undefined };
    const [routes, providers, envelope] = await Promise.all([
      this.settings.get(SETTING.aiRoutes.key, SETTING.aiRoutes.schema),
      this.settings.get(SETTING.aiProviders.key, SETTING.aiProviders.schema),
      this.settings.getOptional(SETTING.aiEnvelope.key, SETTING.aiEnvelope.schema),
    ]);
    try {
      const resolved = this.registry.resolve(input.capability, routes, providers);
      const params = input.params ?? {};
      const images = [
        ...input.inputFileIds,
        ...(input.referenceFileIds ?? []),
        ...(input.memberReferences ?? []).map((m) => m.file_id),
      ];
      if (IMAGE_CAPABILITIES.has(input.capability)) {
        const concepts = Number(params.concepts ?? 1);
        // A representative request: only the counts, the model and the instruction length are priced.
        const req = {
          model_id: resolved.modelId,
          prompt_version: 'estimate',
          instruction: typeof params.instruction === 'string' ? params.instruction : '',
          images: images.map((fileId, i) => ({
            file_id: fileId,
            role: i === 0 ? 'room' : 'reference_layout',
          })),
          concepts: Number.isInteger(concepts) && concepts > 0 ? concepts : 1,
        } as unknown as ImageEditRequest;
        return {
          estimate: Math.max(0, resolved.primary.estimate('editImage', req).paise),
          envelope,
        };
      }
      const req = {
        capability: input.capability,
        model_id: resolved.modelId,
        prompt_version: 'estimate',
        system: '',
        user_text: (input.userText ?? '').slice(0, 8000),
        images: images.slice(0, 4).map((fileId) => ({
          file_id: fileId,
          url: 'estimate',
          mime: 'image/jpeg',
          width: ESTIMATE_IMAGE_SIDE,
          height: ESTIMATE_IMAGE_SIDE,
          sha256: '0'.repeat(64),
        })),
        schema: {},
        // The worker's own output limits (apps/worker/src/ai/run.ts): the larger one for a reading.
        max_output_tokens: input.capability === 'room_analysis' ? 4000 : 1200,
      } as StructuredRequest;
      const op = images.length > 0 ? 'analyseImage' : 'generateText';
      return { estimate: Math.max(0, resolved.primary.estimate(op, req).paise), envelope };
    } catch {
      // No adapter here: preflight has already answered "not set up" for a member route.
      return { estimate: 0, envelope: undefined };
    }
  }

  /** Refuses a run whose estimate would pass the envelope; returns the paise to hold. */
  private async holdEnvelope(
    priced: { estimate: number; envelope: number | undefined },
    now: Date,
    runner?: SpendRunner,
  ): Promise<number> {
    const { estimate, envelope } = priced;
    if (envelope !== undefined && (await this.monthSpend(now, runner)) + estimate > envelope) {
      throw new ApiError('AI_DISABLED', { reason: 'paused' });
    }
    return estimate;
  }

  /**
   * Reaching the monthly envelope pauses the area exactly as the kill switch does (prompt 09 section 7).
   * It is computed on read, not written to `ai.kill_switch`: the API role cannot write settings, and
   * a computed pause lifts by itself when the month turns or staff raise the envelope (D-MB8-07).
   */
  async envelopeReached(envelope: number | undefined, now = new Date()): Promise<boolean> {
    if (envelope === undefined) return false;
    return (await this.monthSpend(now)) >= envelope;
  }
}
