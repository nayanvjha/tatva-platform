import { Inject, Injectable } from '@nestjs/common';
import type { AiRegistry } from '@tatva/ai';
import {
  AI_PROVIDER_NAME_PATTERN,
  type AdminAiPromptList,
  type AdminAiPromptsQuery,
  type AdminAiRunDetail,
  type AdminAiSettingsView,
  type AiCapability,
} from '@tatva/contracts';
import { type DbHandle } from '@tatva/db';
import { ApiError } from '../../common/errors/api-error';
import { ENV, type Env } from '../../config/env';
import { DB } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { AiGatewayService } from './gateway.service';
import { AI_REGISTRY } from './registry.token';
import { iso, isoOrNull } from './sql-values';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The real adapters the platform knows (packages/ai/src/adapters.ts); `fake` only in local and test. */
export const KNOWN_ADAPTERS = ['anthropic', 'gemini', 'openai-image', 'fal'] as const;

/**
 * Event detail keys that could carry member text, provider instructions or signed links. They never
 * reach the staff run detail page (ARD 13, prompt 13 E observability 3).
 */
const HIDDEN_DETAIL_KEY = /url|signed|instruction|prompt|text/i;

/** jsonb read through the Drizzle postgres-js driver arrives as text (see sql-values.ts). */
export function jsonOf<T>(v: unknown): T {
  return (typeof v === 'string' ? JSON.parse(v) : v) as T;
}

function cleanDetail(detail: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(detail)) {
    if (k === 'request_id' || HIDDEN_DETAIL_KEY.test(k)) continue;
    out[k] =
      v && typeof v === 'object' && !Array.isArray(v)
        ? cleanDetail(v as Record<string, unknown>)
        : v;
  }
  return out;
}

const n = (v: unknown) => Number(v ?? 0);

/**
 * ARD 13 staff reads (D-ARD-20): run detail, the settings view and the prompt list. Every query is
 * read only; writes stay in `POST /admin/ai/settings`.
 */
@Injectable()
export class AdminAiReadService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(ENV) private readonly env: Env,
    @Inject(AI_REGISTRY) private readonly registry: AiRegistry,
    private readonly settings: SettingsService,
    private readonly gateway: AiGatewayService,
  ) {}

  /** Adapter names a route or provider switch may name (known real ones, plus registered ones). */
  knownAdapters(): string[] {
    const local = this.env.APP_ENV === 'local' || this.env.APP_ENV === 'test';
    return [...new Set([...(local ? ['fake'] : []), ...KNOWN_ADAPTERS, ...this.registry.names()])];
  }

  registered(): string[] {
    return this.registry.names();
  }

  async runDetail(id: string, includeParams: boolean): Promise<AdminAiRunDetail> {
    if (!UUID.test(id)) throw new ApiError('NOT_FOUND');
    const sql = this.db.sql;
    const [r] = await sql<Record<string, unknown>[]>`
      SELECT id, capability, status, provider, model_id, region, prompt_version, data_left_india, attempt,
             tokens_in, tokens_out, images_out, cost_paise, latency_ms, error_code, created_at, finished_at,
             parent_run_id, started_at, nonce IS NOT NULL AS nonce_set, reserved_paise, answered_model, params, spec_id
        FROM ai_runs WHERE id = ${id}`;
    if (!r) throw new ApiError('NOT_FOUND');
    const events = await sql<Record<string, unknown>[]>`
      SELECT id, step, started_at, finished_at, outcome, provider, latency_ms, detail
        FROM ai_run_events WHERE run_id = ${id} ORDER BY started_at, created_at`;
    const outputs = await sql<Record<string, unknown>[]>`
      SELECT o.id, o.variant_index, o.file_id, o.kept, o.checks, o.created_at, f.moderation_status::text AS moderation_status
        FROM ai_run_outputs o LEFT JOIN files f ON f.id = o.file_id
       WHERE o.run_id = ${id} ORDER BY o.variant_index`;
    const edits = await sql<{ id: string; project_id: string }[]>`
      SELECT id, project_id FROM workspace_edits WHERE run_id = ${id} ORDER BY created_at`;
    const turns = await sql<{ id: string; project_id: string }[]>`
      SELECT id, project_id FROM workspace_turns WHERE run_id = ${id} ORDER BY created_at`;
    const versions = await sql<{ id: string; project_id: string }[]>`
      SELECT v.id, v.project_id FROM redesign_versions v
       WHERE v.run_id = ${id}
          OR v.file_id IN (SELECT file_id FROM ai_run_outputs WHERE run_id = ${id} AND file_id IS NOT NULL)
       ORDER BY v.created_at`;
    const [other] = await sql<{ project_id: string | null }[]>`
      SELECT coalesce(
               (SELECT project_id FROM workspace_specs WHERE id = ${(r.spec_id as string | null) ?? null}::uuid),
               (SELECT project_id FROM workspace_references WHERE analysis_run_id = ${id} LIMIT 1)) AS project_id`;
    const projectId =
      edits[0]?.project_id ??
      turns[0]?.project_id ??
      versions[0]?.project_id ??
      other?.project_id ??
      null;
    const mapped = events.map((e) => {
      const detail = jsonOf<Record<string, unknown>>(e.detail) ?? {};
      const rid = typeof detail.request_id === 'string' ? detail.request_id : null;
      return {
        id: e.id as string,
        step: e.step as string,
        started_at: iso(e.started_at as string),
        finished_at: isoOrNull(e.finished_at as string | null),
        outcome: (e.outcome as string | null) ?? null,
        provider: (e.provider as string | null) ?? null,
        latency_ms: e.latency_ms === null ? null : n(e.latency_ms),
        request_id: rid,
        detail: cleanDetail(detail),
      };
    });
    const params = jsonOf<Record<string, unknown>>(r.params) ?? {};
    return {
      run: {
        id: r.id as string,
        capability: r.capability as AiCapability,
        status: r.status as AdminAiRunDetail['run']['status'],
        provider: (r.provider as string | null) ?? null,
        model_id: (r.model_id as string | null) ?? null,
        region: (r.region as string | null) ?? null,
        prompt_version: r.prompt_version as string,
        data_left_india: Boolean(r.data_left_india),
        attempt: n(r.attempt),
        tokens_in: n(r.tokens_in),
        tokens_out: n(r.tokens_out),
        images_out: n(r.images_out),
        cost_paise: n(r.cost_paise),
        latency_ms: r.latency_ms === null ? null : n(r.latency_ms),
        error_code: (r.error_code as string | null) ?? null,
        created_at: iso(r.created_at as string),
        finished_at: isoOrNull(r.finished_at as string | null),
        parent_run_id: (r.parent_run_id as string | null) ?? null,
        started_at: isoOrNull(r.started_at as string | null),
        nonce_set: Boolean(r.nonce_set),
        reserved_paise: n(r.reserved_paise),
        answered_model: (r.answered_model as string | null) ?? null,
      },
      request_id: mapped.find((e) => e.request_id)?.request_id ?? null,
      params: includeParams ? params : null,
      param_keys: Object.keys(params).sort(),
      events: mapped,
      outputs: outputs.map((o) => ({
        id: o.id as string,
        variant_index: n(o.variant_index),
        file_id: (o.file_id as string | null) ?? null,
        kept: Boolean(o.kept),
        moderation_status: (o.moderation_status as string | null) ?? null,
        checks: o.checks === null ? null : jsonOf<Record<string, unknown>>(o.checks),
        created_at: iso(o.created_at as string),
      })),
      links: {
        project_id: projectId,
        edit_ids: edits.map((e) => e.id),
        turn_ids: turns.map((t) => t.id),
        version_ids: [...new Set(versions.map((v) => v.id))],
      },
    };
  }

  async settingsView(): Promise<AdminAiSettingsView> {
    const [kill, paused, envelope, routes, providers, caps, spend] = await Promise.all([
      this.settings.getOptional(SETTING.aiKillSwitch.key, SETTING.aiKillSwitch.schema),
      this.settings.getOptional(SETTING.aiPaused.key, SETTING.aiPaused.schema),
      this.settings.getOptional(SETTING.aiEnvelope.key, SETTING.aiEnvelope.schema),
      this.settings.getOptional(SETTING.aiRoutes.key, SETTING.aiRoutes.schema),
      this.settings.getOptional(SETTING.aiProviders.key, SETTING.aiProviders.schema),
      this.settings.getOptional(SETTING.aiCapabilities.key, SETTING.aiCapabilities.schema),
      this.gateway.monthSpend(),
    ]);
    const workflowContext = await this.settings
      .getOptional(SETTING.aiWorkflowsContext.key, SETTING.aiWorkflowsContext.schema)
      .catch(() => undefined);
    const prompts = await this.db.sql<{ capability: AiCapability; version: string }[]>`
      SELECT capability::text AS capability, version FROM ai_prompts WHERE active ORDER BY capability`;
    const registered = new Set(this.registry.names());
    return {
      kill_switch: kill ?? false,
      paused_capabilities: paused ?? [],
      envelope_paise_month: envelope ?? null,
      month_spend_paise: Math.round(spend),
      routes: routes ?? {},
      providers: providers ?? {},
      capabilities: caps ?? {},
      active_prompts: Object.fromEntries(prompts.map((p) => [p.capability, p.version])),
      ...(workflowContext ? { workflow_context: workflowContext } : {}),
      adapters: this.knownAdapters()
        .filter((a) => AI_PROVIDER_NAME_PATTERN.test(a))
        .map((name) => ({ name, set_up: registered.has(name) })),
      pickup: { api_cache_ms: this.env.SETTINGS_CACHE_MS, worker: 'every_job' },
    };
  }

  async prompts(q: AdminAiPromptsQuery): Promise<AdminAiPromptList> {
    const rows = await this.db.sql<Record<string, unknown>[]>`
      SELECT id, capability::text AS capability, version, owner, active, system, template, created_at
        FROM ai_prompts
       WHERE ${q.capability ? this.db.sql`capability = ${q.capability}::ai_capability` : this.db.sql`true`}
       ORDER BY capability, created_at DESC, version DESC`;
    return {
      data: rows.map((p) => ({
        id: p.id as string,
        capability: p.capability as AiCapability,
        version: p.version as string,
        owner: p.owner as string,
        active: Boolean(p.active),
        system: p.system as string,
        template: p.template as string,
        created_at: iso(p.created_at as string),
      })),
    };
  }
}
