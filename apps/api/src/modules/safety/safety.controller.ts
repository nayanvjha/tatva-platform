import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  BlocksQuery,
  CreateBlock,
  CreateReport,
  type BlockCreated,
  type BlockedUserPage,
  type ReportCreated,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { BlocksService } from './blocks.service';
import { ReportsService } from './reports.service';

/** A malformed id answers 404 like any other member the caller has not blocked. */
const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

/**
 * Blocking is open to active and suspended members (SRS rule 7, MVP-D-080); a member whose
 * deletion is pending is refused by the guard (DELETION_PENDING).
 */
const BLOCKS = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'any',
} as const;

/** Reporting needs an active account (SRS rule 18): suspended and deletion pending get 403. */
const REPORTS = { realm: 'app', auth: 'session', states: ['active'], role: 'any' } as const;

/**
 * A12 Safety (08 §2.13, P10-PLAN §5): blocks and reports. L-23 and L-24 are counted from their
 * tables in the services; the list keeps the default bucket (L-29).
 */
@Controller()
export class SafetyController {
  constructor(
    private readonly blocks: BlocksService,
    private readonly reports: ReportsService,
  ) {}

  /** BF-140 (DS-060): the Plan Studio reports a plan comment with the web session cookie too. */
  @Post('reports')
  @Access(REPORTS)
  @WebSession()
  async report(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(CreateReport)) body: CreateReport,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ReportCreated> {
    const result = await this.reports.create(actor, body, idempotencyKey);
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  @Post('blocks')
  @HttpCode(201)
  @Access(BLOCKS)
  create(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(CreateBlock)) body: CreateBlock,
  ): Promise<BlockCreated> {
    return this.blocks.create(actor, body);
  }

  @Get('blocks')
  @Access(BLOCKS)
  list(
    @CurrentUser() actor: UserActor,
    @Query(new ZodPipe(BlocksQuery)) query: BlocksQuery,
  ): Promise<BlockedUserPage> {
    return this.blocks.list(actor, query);
  }

  @Delete('blocks/:userId')
  @HttpCode(204)
  @Access(BLOCKS)
  async remove(
    @CurrentUser() actor: UserActor,
    @Param('userId', uuid) userId: string,
  ): Promise<void> {
    await this.blocks.remove(actor, userId);
  }
}
