import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  AdminAiRulesQuery,
  AiRuleId,
  AiRuleTransitionRequest,
  CreateAiRuleDraft,
  CreateAiRuleTest,
  type AdminAiRuleList,
  type AdminAiRuleRow,
  type AiRuleTestRun,
  type DesignRulesResponse,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ActionReason } from '../../common/http/action-reason';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { LiveRulesService } from './live-rules.service';
import { RulebookService } from './rulebook.service';

const ruleId = new ZodPipe(AiRuleId);
const version = new ParseIntPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

/**
 * AI3-03 `GET /design/rules`: the active clearance values the validator uses, for the phone and
 * web to run the same checks as the API. Member session (the phone only validates inside a signed-in
 * design project). Cached privately for an hour with the set version as the ETag; a matching
 * `If-None-Match` answers 304. An app that cannot fetch it keeps its compiled defaults.
 */
@Controller('design')
export class DesignRulesController {
  constructor(private readonly live: LiveRulesService) {}

  @Get('rules')
  @Access({ realm: 'app', auth: 'session', states: ['active', 'suspended'], role: 'any' })
  rules(
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): DesignRulesResponse | undefined {
    const body = this.live.response();
    const etag = `"${body.version}"`;
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('ETag', etag);
    if (ifNoneMatch && ifNoneMatch.split(',').some((t) => t.trim() === etag)) {
      res.status(304);
      return undefined;
    }
    return body;
  }
}

/** Ops and Super admin read and draft; approving, activating and retiring are Super admin only. */
const READ = { realm: 'admin', auth: 'staff', staffRoles: ['ops', 'super_admin'] } as const;

/**
 * AI3-03 staff rulebook (`/console/ai/rules`). Every write takes an `X-Action-Reason` and writes an
 * `audit_log` row in its transaction. New versions are always drafts.
 */
@Controller('admin/ai/rules')
export class AdminAiRulesController {
  constructor(private readonly rules: RulebookService) {}

  @Get()
  @Access(READ)
  list(@Query(new ZodPipe(AdminAiRulesQuery)) q: AdminAiRulesQuery): Promise<AdminAiRuleList> {
    return this.rules.list(q);
  }

  @Get(':id')
  @Access(READ)
  versions(@Param('id', ruleId) id: string): Promise<AdminAiRuleList> {
    return this.rules.versions(id);
  }

  @Post(':id/versions')
  @Access(READ)
  @HttpCode(201)
  draft(
    @CurrentStaff() staff: StaffActor,
    @Param('id', ruleId) id: string,
    @Body(new ZodPipe(CreateAiRuleDraft)) body: CreateAiRuleDraft,
    @ActionReason('R') reason: string,
  ): Promise<AdminAiRuleRow> {
    return this.rules.createDraft({ staffId: staff.staffId, reason }, id, body);
  }

  @Post(':id/versions/:version/tests')
  @Access(READ)
  @HttpCode(201)
  addTest(
    @CurrentStaff() staff: StaffActor,
    @Param('id', ruleId) id: string,
    @Param('version', version) v: number,
    @Body(new ZodPipe(CreateAiRuleTest)) body: CreateAiRuleTest,
    @ActionReason('R') reason: string,
  ): Promise<AdminAiRuleRow> {
    return this.rules.addTest({ staffId: staff.staffId, reason }, id, v, body);
  }

  @Post(':id/versions/:version/tests/run')
  @Access(READ)
  @HttpCode(200)
  runTests(
    @CurrentStaff() staff: StaffActor,
    @Param('id', ruleId) id: string,
    @Param('version', version) v: number,
    @ActionReason('R') reason: string,
  ): Promise<AiRuleTestRun> {
    return this.rules.runTests({ staffId: staff.staffId, reason }, id, v);
  }

  /** `tested` is Ops and Super admin; `approved`, `active` and `retired` are Super admin only. */
  @Post(':id/versions/:version/status')
  @Access(READ)
  @HttpCode(200)
  status(
    @CurrentStaff() staff: StaffActor,
    @Param('id', ruleId) id: string,
    @Param('version', version) v: number,
    @Body(new ZodPipe(AiRuleTransitionRequest)) body: AiRuleTransitionRequest,
    @ActionReason('C1') reason: string,
  ): Promise<AdminAiRuleRow> {
    if (body.to !== 'tested' && staff.role !== 'super_admin') {
      throw new ApiError('STAFF_ROLE_REQUIRED');
    }
    return this.rules.transition({ staffId: staff.staffId, reason }, id, v, body);
  }
}
