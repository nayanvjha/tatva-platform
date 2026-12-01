import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  appendWorkflowContext,
  buildWorkflowContext,
  type WorkflowContext,
  type WorkflowContextQuery,
} from '@tatva/ai';
import { recordWorkflowContextEvent, sqlWorkflowContextLoader, type DbHandle } from '@tatva/db';
import { DB } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

/** A built context with the time it took, for the event written once the run row exists. */
export interface TimedWorkflowContext extends WorkflowContext {
  startedAt: number;
  latencyMs: number;
}

/**
 * AI3-05: the API side of the workflow context helper for its inline Claude steps (`design_turn`,
 * `design_spec` prompt assist). Reads `ai.workflows.context`; when it is off for the capability,
 * nothing else is read and the system text is returned unchanged. The SQL and the block are shared
 * with the worker (`@tatva/db`, `@tatva/ai`).
 */
@Injectable()
export class WorkflowContextService {
  private readonly log = new Logger(WorkflowContextService.name);

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly settings: SettingsService,
  ) {}

  async build(capability: string, query: WorkflowContextQuery): Promise<TimedWorkflowContext> {
    const startedAt = Date.now();
    const setting = await this.settings
      .getOptional(SETTING.aiWorkflowsContext.key, SETTING.aiWorkflowsContext.schema)
      .catch(() => undefined);
    const out = await buildWorkflowContext(
      { capability, setting, query },
      sqlWorkflowContextLoader(this.db.sql),
    );
    return { ...out, startedAt, latencyMs: Date.now() - startedAt };
  }

  /** The system text with the block in its fixed place (unchanged when there is none). */
  apply(system: string, ctx: WorkflowContext): string {
    return appendWorkflowContext(system, ctx.block);
  }

  /** One `workflow_context` event for a run that went through `build` with the switch on. */
  async record(runId: string, ctx: TimedWorkflowContext): Promise<void> {
    if (!ctx.detail) return;
    const ok = await recordWorkflowContextEvent(
      this.db.sql,
      runId,
      { startedAt: ctx.startedAt, latencyMs: ctx.latencyMs },
      { ...ctx.detail },
    );
    if (!ok)
      this.log.warn(JSON.stringify({ event: 'workflow_context.not_recorded', run_id: runId }));
  }
}
