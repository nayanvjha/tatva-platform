import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import {
  AdminAiMetricsQuery,
  AdminAiPromptsQuery,
  AdminAiRunDetailQuery,
  AdminAiRunsQuery,
  AdminAiSettings,
  AiCapabilitiesSetting,
  AiRoute,
  type AdminAiMetrics,
  type AdminAiPromptList,
  type AdminAiRunDetail,
  type AdminAiRunList,
  type AdminAiSettingsView,
} from '@tatva/contracts';
import { type DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { Request } from 'express';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { ActionReason, readActionReason } from '../../common/http/action-reason';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DB } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { AdminAiReadService, jsonOf } from './admin-ai-read.service';
import { AiMetricsService } from './metrics.service';
import { ScorecardService } from './scorecard.service';
import { AiRunsService } from './runs.service';

/** Staff AI reads: Ops and Super admin. */
const READ = { realm: 'admin', auth: 'staff', staffRoles: ['ops', 'super_admin'] } as const;

/**
 * Staff AI routes (21/08 C.5, MB-8 T14). Provenance is always visible; the output only with
 * `?include=output` and an `X-Access-Reason`, which writes an audit row. Settings writes (kill
 * switch, paused capabilities, envelope) are super admin only and audited with `X-Action-Reason`.
 *
 * ARD 13 (D-ARD-20): run detail, metrics, the settings view and the prompt list (Ops and Super
 * admin), and the settings write extended to routes, providers, capability switches and the active
 * prompt. `POST /admin/ai/settings` stays the only write path; prompt text is created only in seeds
 * reviewed in git.
 */
@Controller('admin/ai')
export class AdminAiController {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly runs: AiRunsService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly reads: AdminAiReadService,
    private readonly metricsService: AiMetricsService,
    private readonly scorecard: ScorecardService,
  ) {}

  @Get('runs')
  @Access(READ)
  async list(
    @CurrentStaff() staff: StaffActor,
    @Query(new ZodPipe(AdminAiRunsQuery)) query: AdminAiRunsQuery,
    @Req() req: Request,
  ): Promise<AdminAiRunList> {
    if (query.include === 'output') {
      const reason = readActionReason(req, 'R', 'X-Access-Reason');
      await this.db.db.transaction((tx) =>
        this.audit.write(tx, {
          actor: { actorType: 'staff', actorId: staff.staffId, reason },
          action: 'ai.read_output',
          entityType: 'ai_runs',
          entityId: null,
          after: { capability: query.capability ?? null, status: query.status ?? null },
        }),
      );
    }
    return this.runs.adminList(query);
  }

  /** ARD 13: one run with its events timeline, outputs and links; params only with a reason. */
  @Get('runs/:id')
  @Access(READ)
  async detail(
    @CurrentStaff() staff: StaffActor,
    @Param('id') id: string,
    @Query(new ZodPipe(AdminAiRunDetailQuery)) query: AdminAiRunDetailQuery,
    @Req() req: Request,
  ): Promise<AdminAiRunDetail> {
    const withParams = query.include === 'params';
    const reason = withParams ? readActionReason(req, 'R', 'X-Access-Reason') : null;
    const detail = await this.reads.runDetail(id, withParams);
    if (reason) {
      await this.db.db.transaction((tx) =>
        this.audit.write(tx, {
          actor: { actorType: 'staff', actorId: staff.staffId, reason },
          action: 'ai.read_params',
          entityType: 'ai_runs',
          entityId: detail.run.id,
          after: { param_keys: detail.param_keys },
        }),
      );
    }
    return detail;
  }

  /** ARD 13: latency, failure, retry and cost figures computed from the run tables. */
  @Get('metrics')
  @Access(READ)
  metrics(
    @Query(new ZodPipe(AdminAiMetricsQuery)) query: AdminAiMetricsQuery,
  ): Promise<AdminAiMetrics> {
    return this.metricsService.metrics(query);
  }

  /** ARD 13: current AI settings and which adapters are set up (never a key value). */
  @Get('settings')
  @Access(READ)
  settingsView(): Promise<AdminAiSettingsView> {
    return this.reads.settingsView();
  }

  /** ARD 13: stored prompt versions with their text, for review. No create route. */
  @Get('prompts')
  @Access(READ)
  prompts(
    @Query(new ZodPipe(AdminAiPromptsQuery)) query: AdminAiPromptsQuery,
  ): Promise<AdminAiPromptList> {
    return this.reads.prompts(query);
  }

  @Post('settings')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ['super_admin'] })
  @HttpCode(204)
  async updateSettings(
    @CurrentStaff() staff: StaffActor,
    @Body(new ZodPipe(AdminAiSettings)) body: AdminAiSettings,
    @ActionReason('R') reason: string,
  ): Promise<void> {
    const registered = new Set(this.reads.registered());
    const known = new Set(this.reads.knownAdapters());
    const allowed = new Set(body.allow_not_set_up ?? []);
    const providerOk = (name: string) =>
      registered.has(name) || (allowed.has(name) && known.has(name));
    const refuse = (field: string, rule: string): never => {
      throw new ApiError('VALIDATION_FAILED', { fields: { [field]: rule } });
    };
    for (const [cap, r] of Object.entries(body.routes ?? {})) {
      if (!r) continue;
      if (!providerOk(r.primary)) refuse(`routes.${cap}.primary`, 'provider_not_set_up');
      if (r.fallback && !providerOk(r.fallback))
        refuse(`routes.${cap}.fallback`, 'provider_not_set_up');
    }
    for (const name of Object.keys(body.providers ?? {}))
      if (!known.has(name)) refuse(`providers.${name}`, 'unknown_provider');

    // W1.02 (AC-05): a capability switched on (unpaused, or its flag set true) is refused while its
    // latest decided scorecard run says reject or do not use; the refusal is audited.
    const turningOn = new Set<string>(
      Object.entries(body.capabilities ?? {})
        .filter(([, on]) => on === true)
        .map(([cap]) => cap),
    );
    if (body.paused_capabilities !== undefined) {
      const was = await this.settings.getOptional(SETTING.aiPaused.key, SETTING.aiPaused.schema);
      for (const cap of was ?? []) if (!body.paused_capabilities.includes(cap)) turningOn.add(cap);
    }
    const blocked = await this.scorecard.blocked([...turningOn]);
    if (blocked.length > 0) {
      await this.db.db.transaction((tx) =>
        this.audit.write(tx, {
          actor: { actorType: 'staff', actorId: staff.staffId, reason },
          action: 'ai.settings_refused',
          entityType: 'settings',
          entityId: null,
          after: { blocked },
        }),
      );
      throw new ApiError('SCORECARD_BLOCKED', { capabilities: blocked });
    }

    const touched = new Set<string>();
    await this.db.db.transaction(async (tx) => {
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      const read = async (key: string): Promise<unknown> => {
        const rows = await tx.execute<{ value: unknown }>(
          sql`SELECT value FROM settings WHERE key = ${key} FOR UPDATE`,
        );
        return rows[0] ? jsonOf(rows[0].value) : undefined;
      };
      const put = async (key: string, value: unknown) => {
        if (!(key in before)) before[key] = (await read(key)) ?? null;
        after[key] = value;
        touched.add(key);
        await tx.execute(sql`
          INSERT INTO settings (key, value, description)
          VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'MB-8 staff Tatva AI setting')
          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
      };
      if (body.kill_switch !== undefined) await put(SETTING.aiKillSwitch.key, body.kill_switch);
      if (body.paused_capabilities !== undefined)
        await put(SETTING.aiPaused.key, body.paused_capabilities);
      if (body.envelope_paise_month !== undefined) {
        if (body.envelope_paise_month === null) {
          before[SETTING.aiEnvelope.key] = (await read(SETTING.aiEnvelope.key)) ?? null;
          after[SETTING.aiEnvelope.key] = null;
          touched.add(SETTING.aiEnvelope.key);
          await tx.execute(sql`DELETE FROM settings WHERE key = ${SETTING.aiEnvelope.key}`);
        } else await put(SETTING.aiEnvelope.key, body.envelope_paise_month);
      }
      if (body.routes && Object.keys(body.routes).length > 0) {
        const current = ((await read(SETTING.aiRoutes.key)) ?? {}) as Record<
          string,
          Record<string, unknown>
        >;
        const next = { ...current };
        for (const [cap, r] of Object.entries(body.routes)) {
          if (!r) continue;
          const old = current[cap] ?? {};
          const route: Record<string, unknown> = {
            primary: r.primary,
            model_id: r.model_id,
            region: r.region,
          };
          const fallback = r.fallback === undefined ? old.fallback : r.fallback;
          if (fallback) {
            route.fallback = fallback;
            const fm =
              r.fallback_model_id === undefined ? old.fallback_model_id : r.fallback_model_id;
            if (fm) route.fallback_model_id = fm;
          }
          const parsed = AiRoute.safeParse(route);
          if (!parsed.success) refuse(`routes.${cap}`, 'invalid_route');
          next[cap] = route;
        }
        await put(SETTING.aiRoutes.key, next);
      }
      if (body.providers && Object.keys(body.providers).length > 0) {
        const current = ((await read(SETTING.aiProviders.key)) ?? {}) as Record<string, unknown>;
        await put(SETTING.aiProviders.key, { ...current, ...body.providers });
      }
      if (body.capabilities && Object.keys(body.capabilities).length > 0) {
        const current = ((await read(SETTING.aiCapabilities.key)) ?? {}) as Record<string, unknown>;
        const merged = { ...current, ...body.capabilities };
        if (!AiCapabilitiesSetting.safeParse(merged).success)
          refuse('capabilities', 'invalid_capabilities');
        await put(SETTING.aiCapabilities.key, merged);
      }
      // AI3-05: the workflow context switch, replaced whole (the schema checked it).
      if (body.workflow_context !== undefined)
        await put(SETTING.aiWorkflowsContext.key, body.workflow_context);
      if (body.prompt_activation) {
        const { capability, version } = body.prompt_activation;
        const found = await tx.execute<{ id: string }>(
          sql`SELECT id FROM ai_prompts WHERE capability = ${capability}::ai_capability AND version = ${version}`,
        );
        if (!found[0]) refuse('prompt_activation.version', 'prompt_version_unknown');
        const was = await tx.execute<{ version: string }>(
          sql`SELECT version FROM ai_prompts WHERE capability = ${capability}::ai_capability AND active`,
        );
        await tx.execute(
          sql`UPDATE ai_prompts SET active = false WHERE capability = ${capability}::ai_capability AND active`,
        );
        await tx.execute(sql`UPDATE ai_prompts SET active = true WHERE id = ${found[0]!.id}`);
        before.prompt_activation = { capability, version: was[0]?.version ?? null };
        after.prompt_activation = { capability, version };
      }
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'ai.settings_update',
        entityType: 'settings',
        entityId: null,
        before,
        after,
      });
    });
    // Active prompts are read straight from `ai_prompts` per run (gateway and worker); no cache.
    for (const k of touched) this.settings.invalidate(k);
  }
}
