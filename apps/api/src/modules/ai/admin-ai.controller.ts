import { Body, Controller, Get, HttpCode, Post, Query, Req } from '@nestjs/common';
import { AdminAiRunsQuery, AdminAiSettings, type AdminAiRunList } from '@tatva/contracts';
import { type DbHandle } from '@tatva/db';
import { Inject } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Request } from 'express';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import { ActionReason, readActionReason } from '../../common/http/action-reason';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DB } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { AiRunsService } from './runs.service';

/**
 * Staff AI routes (21/08 C.5, MB-8 T14). Provenance is always visible; the output only with
 * `?include=output` and an `X-Access-Reason`, which writes an audit row. Settings writes (kill
 * switch, paused capabilities, envelope) are super admin only and audited with `X-Action-Reason`.
 */
@Controller('admin/ai')
export class AdminAiController {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly runs: AiRunsService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  @Get('runs')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ['ops', 'super_admin'] })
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

  @Post('settings')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ['super_admin'] })
  @HttpCode(204)
  async updateSettings(
    @CurrentStaff() staff: StaffActor,
    @Body(new ZodPipe(AdminAiSettings)) body: AdminAiSettings,
    @ActionReason('R') reason: string,
  ): Promise<void> {
    await this.db.db.transaction(async (tx) => {
      const put = async (key: string, value: unknown) => {
        await tx.execute(sql`
          INSERT INTO settings (key, value, description)
          VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'MB-8 staff AI setting')
          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
      };
      if (body.kill_switch !== undefined) await put(SETTING.aiKillSwitch.key, body.kill_switch);
      if (body.paused_capabilities !== undefined)
        await put(SETTING.aiPaused.key, body.paused_capabilities);
      if (body.envelope_paise_month !== undefined) {
        if (body.envelope_paise_month === null) {
          await tx.execute(sql`DELETE FROM settings WHERE key = ${SETTING.aiEnvelope.key}`);
        } else await put(SETTING.aiEnvelope.key, body.envelope_paise_month);
      }
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'ai.settings_update',
        entityType: 'settings',
        entityId: null,
        after: body as Record<string, unknown>,
      });
    });
    for (const k of [SETTING.aiKillSwitch.key, SETTING.aiPaused.key, SETTING.aiEnvelope.key])
      this.settings.invalidate(k);
  }
}
