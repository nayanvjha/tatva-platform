import { Inject, Injectable } from '@nestjs/common';
import { adapterAllowedFor, aiAdapterNames, FAKE_ADAPTER, REAL_ADAPTERS } from '@tatva/ai';
import {
  AiProvidersSetting,
  AiRoutesSetting,
  FEATURE_FLAGS,
  FEATURE_FLAGS_KEY,
  FLAG_BACKING_KEYS,
  FeatureFlagsSetting,
  backingPath,
  flagDefault,
  resolveFeatureFlags,
  type AdminAiProvider,
  type AdminFeatureChange,
  type AdminFeatureStatus,
  type AiCapability,
  type AppFeatures,
  type FeatureFlagDef,
  type FeatureFlagId,
  type FeatureNeed,
  type ResolvedFlag,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { ApiError } from '../../common/errors/api-error';
import { ENV, type Env } from '../../config/env';
import { DB } from '../../infra/infra.module';
import { SETTING } from './keys';
import { SettingsService } from './settings.service';

type SourceNeed = Exclude<FeatureNeed, 'ai_key'>;

/**
 * Outside sources a flag needs. SD-13 (the Vastu rule source) is DECIDED as option A (16 Nov 2026)
 * and its rules ship in `@tatva/design` (BF-195), so it is met in every environment (EC-015,
 * D-EC-1504). SD-12 (rates) is decided as B, staged: the rate source is met only where members may
 * see rupee bands (`features.plan_estimates` and `features.plan_estimates_display`, the second
 * waiting for the source's written permission) and staff have published at least one rate card
 * (EC-016, D-EC-1605). Until then "Cost estimate" stays "not set up yet", honestly.
 */
const SWITCH_ON = (v: unknown): boolean => (v as { enabled?: unknown } | null)?.enabled === true;

/**
 * Providers named by D-EC-03 and the variable each reads; the value is never read out. ARD 03B
 * (canonical amendment 23): the adapters `openai-image` (OPENAI_API_KEY) and `fal` (FAL_KEY) are
 * added; the older `openai` row stays (it reports the key for a name with no adapter, as before).
 * The engine flags (P03C) need: `ai_workspace` room_redesign (gemini, fallback openai-image),
 * `ai_workspace_edits` room_edit (openai-image, fallback gemini), `ai_workspace_segmentation`
 * room_segment (fal, which stays "not set up" while its terms allow training on inputs).
 */
export const KEYED_PROVIDERS: readonly {
  name: string;
  key: 'GEMINI_API_KEY' | 'OPENAI_API_KEY' | 'ANTHROPIC_API_KEY' | 'FAL_KEY';
}[] = [
  { name: 'anthropic', key: 'ANTHROPIC_API_KEY' },
  { name: 'gemini', key: 'GEMINI_API_KEY' },
  { name: 'openai', key: 'OPENAI_API_KEY' },
  { name: 'openai-image', key: 'OPENAI_API_KEY' },
  { name: 'fal', key: 'FAL_KEY' },
];

/** The capabilities a flag owns (`ai.capabilities` fields). */
const capabilitiesOf = (def: FeatureFlagDef): AiCapability[] =>
  def.backing.filter((b) => b.key === 'ai.capabilities').map((b) => b.field as AiCapability);

/** The capabilities of the flags a flag requires (one level), for a flag that owns none. */
const requiredCapabilities = (def: FeatureFlagDef): AiCapability[] => [
  ...new Set(
    (def.requires ?? []).flatMap((id) => {
      const req = FEATURE_FLAGS.find((f) => f.id === id);
      return req ? capabilitiesOf(req) : [];
    }),
  ),
];

/**
 * EC-003: the one place that answers which features are on in this environment (registry in
 * `@tatva/contracts`), for `GET /app/features`, the console's Feature status page and route checks
 * of sub-switches (`room_upload`, `sharing`). The settings overlay applies the same rules to the
 * switches flags own, so existing checks agree with this service.
 */
@Injectable()
export class FeatureFlagsService {
  constructor(
    private readonly settings: SettingsService,
    @Inject(ENV) private readonly env: Env,
    @Inject(DB) private readonly db: DbHandle,
  ) {}

  /** The stored switches by `key#field`, without the overlay. */
  private async stored(): Promise<Map<string, boolean>> {
    const out = new Map<string, boolean>();
    const values = await Promise.all(FLAG_BACKING_KEYS.map((k) => this.settings.raw(k)));
    FLAG_BACKING_KEYS.forEach((key, i) => {
      const v = values[i];
      if (v && typeof v === 'object')
        for (const [field, val] of Object.entries(v as Record<string, unknown>))
          if (typeof val === 'boolean') out.set(`${key}#${field}`, val);
    });
    return out;
  }

  /** Whether a capability's route reaches an adapter that may run here (D-EC-02). */
  private async aiRunnable(): Promise<(cap: AiCapability) => boolean> {
    const [routesRaw, providersRaw] = await Promise.all([
      this.settings.raw('ai.routes'),
      this.settings.raw('ai.providers'),
    ]);
    const routes = AiRoutesSetting.parse(routesRaw ?? {});
    const providers = AiProvidersSetting.parse(providersRaw ?? {});
    const here = new Set(aiAdapterNames(this.env.APP_ENV, this.env));
    return (cap) => {
      const name = routes[cap]?.primary;
      // ARD 03B: an adapter whose terms allow training on inputs never serves a photo capability.
      return (
        !!name &&
        here.has(name) &&
        providers[name]?.enabled === true &&
        adapterAllowedFor(name, cap)
      );
    };
  }

  /** Whether each outside source is in place here (see `SourceNeed` above). */
  private async sources(): Promise<Record<SourceNeed, boolean>> {
    const [estimates, display] = await Promise.all([
      this.settings.raw(SETTING.planEstimates.key),
      this.settings.raw(SETTING.planEstimatesDisplay.key),
    ]);
    let rate = SWITCH_ON(estimates) && SWITCH_ON(display);
    if (rate) {
      const [row] = await this.db.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM rate_cards WHERE status = 'published'`;
      rate = (row?.n ?? 0) > 0;
    }
    return { rate_source: rate, vastu_source: true };
  }

  /** Every flag resolved for this environment. */
  async resolve(): Promise<Record<FeatureFlagId, ResolvedFlag>> {
    const [overrides, stored, runnable, sources] = await Promise.all([
      this.settings.flagOverrides(),
      this.stored(),
      this.aiRunnable(),
      this.sources(),
    ]);
    return resolveFeatureFlags({
      appEnv: this.env.APP_ENV,
      overrides,
      stored,
      setUp: (need, id) => {
        if (need !== 'ai_key') return sources[need];
        const def = FEATURE_FLAGS.find((f) => f.id === id)!;
        // A flag backed by several capabilities counts as set up when every capability switched on
        // in `ai.capabilities` is runnable here. A capability switched off (for example plan_render
        // with no image provider) does not hold back the ones that can run; its own route still
        // refuses with "not set up" if called.
        // RR: a flag that owns no capability of its own (redesign_variations: "several redesign
        // versions") is set up when the flags it requires are; before, an empty list always
        // answered not set up, so variations stayed off while ai_redesign was on.
        const caps =
          capabilitiesOf(def).length > 0 ? capabilitiesOf(def) : requiredCapabilities(def);
        const on = caps.filter((c) => stored.get(`ai.capabilities#${c}`) === true);
        const check = on.length > 0 ? on : caps;
        return check.length > 0 && check.every(runnable);
      },
    });
  }

  async isOn(id: FeatureFlagId): Promise<boolean> {
    return (await this.resolve())[id].on;
  }

  /** Throws `error` (by default NOT_FOUND, as other switched-off areas) unless the flag is on. */
  async assertOn(
    id: FeatureFlagId,
    error: () => ApiError = () => new ApiError('NOT_FOUND'),
  ): Promise<void> {
    if (!(await this.isOn(id))) throw error();
  }

  /** `GET /app/features`: state and missing needs per flag; nothing staff-only. */
  async forApp(): Promise<AppFeatures> {
    const all = await this.resolve();
    return {
      flags: Object.fromEntries(
        FEATURE_FLAGS.map((f) => [f.id, { state: all[f.id].state, missing: all[f.id].missing }]),
      ),
    };
  }

  /** `GET /admin/features` (EC-A-01, EC-A-10). Keys are reported as present or not, never read out. */
  async forConsole(): Promise<AdminFeatureStatus> {
    const [all, overridesRaw, changes, providersRaw, routesRaw, sources] = await Promise.all([
      this.resolve(),
      this.settings.raw(FEATURE_FLAGS_KEY),
      this.changes(),
      this.settings.raw('ai.providers'),
      this.settings.raw('ai.routes'),
      this.sources(),
    ]);
    const overrides = overridesRaw ? FeatureFlagsSetting.parse(overridesRaw).overrides : {};
    const flags = FEATURE_FLAGS.map((def) => ({
      id: def.id,
      title: def.title,
      area: def.area,
      brief: def.brief,
      built: def.built,
      note: def.note,
      backing: def.backing.map(backingPath),
      follows: def.follows ?? null,
      requires: [...(def.requires ?? [])],
      defaults: {
        local: flagDefault(def, 'local'),
        staging: flagDefault(def, 'staging'),
        production: flagDefault(def, 'production'),
      },
      override: overrides[def.id] ?? null,
      here: { state: all[def.id].state, source: all[def.id].source, missing: all[def.id].missing },
      last_change: lastChangeFor(def, changes),
    }));
    const runnableHere = new Set(aiAdapterNames(this.env.APP_ENV, this.env));
    const providers = AiProvidersSetting.parse(providersRaw ?? {});
    const routes = AiRoutesSetting.parse(routesRaw ?? {});
    const names = [
      ...new Set([...KEYED_PROVIDERS.map((p) => p.name), FAKE_ADAPTER, ...Object.keys(providers)]),
    ];
    const usedBy = (name: string) =>
      Object.entries(routes)
        .filter(([, r]) => r?.primary === name || r?.fallback === name)
        .map(([cap]) => cap)
        .sort();
    const providerRows: AdminAiProvider[] = names.map((name) => {
      const keyed = KEYED_PROVIDERS.find((p) => p.name === name);
      return {
        name,
        key_configured: keyed ? Boolean(this.env[keyed.key]) : null,
        adapter_built: name === FAKE_ADAPTER || REAL_ADAPTERS.includes(name),
        allowed_here: runnableHere.has(name),
        enabled_in_settings: providers[name]?.enabled === true,
        used_by: usedBy(name),
      };
    });
    return {
      environment: this.env.APP_ENV,
      flags,
      needs: {
        ai_key: KEYED_PROVIDERS.some(
          (p) => Boolean(this.env[p.key]) && REAL_ADAPTERS.includes(p.name),
        ),
        ...sources,
      },
      providers: providerRows,
    };
  }

  /** Recent switch changes: staff `settings.update` and staging deploy rows, newest first. */
  private async changes(): Promise<ChangeRow[]> {
    const keys = [...FLAG_BACKING_KEYS, FEATURE_FLAGS_KEY];
    return this.db.sql<ChangeRow[]>`
      SELECT a.created_at, a.action, a.actor_type, a.actor_id, a.reason, a.before, a.after
        FROM audit_log a
       WHERE a.action IN ('settings.update', 'settings.staging_feature_on')
         AND (a.after->>'key' = ANY(${keys}::text[]) OR a.after->>'key' LIKE 'ai.capabilities.%')
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT 500`;
  }
}

interface ChangeRow {
  created_at: Date | string;
  action: string;
  actor_type: string;
  actor_id: string | null;
  reason: string | null;
  before: { key?: string; value?: unknown } | null;
  after: { key?: string; value?: unknown } | null;
}

const overrideOf = (v: unknown, id: FeatureFlagId): unknown =>
  (v as { overrides?: Record<string, unknown> } | undefined)?.overrides?.[id];

function lastChangeFor(def: FeatureFlagDef, rows: ChangeRow[]): AdminFeatureChange | null {
  const keys = new Set(def.backing.map((b) => b.key));
  const caps = new Set(capabilitiesOf(def).map((c) => `ai.capabilities.${c}`));
  const row = rows.find((r) => {
    const key = r.after?.key ?? '';
    if (key === FEATURE_FLAGS_KEY)
      return overrideOf(r.before?.value, def.id) !== overrideOf(r.after?.value, def.id);
    if (key.startsWith('ai.capabilities.')) return caps.has(key);
    return keys.has(key);
  });
  if (!row) return null;
  return {
    at: new Date(row.created_at).toISOString(),
    action: row.action,
    key: row.after?.key ?? null,
    actor: row.actor_type === 'staff' ? `staff ${row.actor_id ?? ''}`.trim() : row.actor_type,
    reason: row.reason,
  };
}
