import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Res,
} from '@nestjs/common';
import {
  CreateProDocument,
  PatchProDocument,
  ProTool,
  SendProDocument,
  StartProDraft,
  type AiRun,
  type Message,
  type ProDocument,
  type ProDocumentList,
  type ProToolsStatus,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { ProToolsService } from './pro-tools.service';

const conversationId = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const documentId = new ParseUUIDPipe({
  exceptionFactory: () => new ApiError('PRO_DOCUMENT_NOT_FOUND'),
});
const toolParam = new ZodPipe(ProTool);

/** Professional only (D-TB-99): a homeowner answers ROLE_REQUIRED. */
const PROFESSIONAL = {
  realm: 'app',
  auth: 'session',
  states: ['active'],
  role: 'professional',
} as const;

/** `ai.read` and `ai.write`, as the AI routes (L-40, L-41). */
const AI_READ = {
  id: 'L-40',
  limit: 120,
  windowS: 60,
  key: 'user',
  limitSetting: 'ai_read_per_min',
} as const;
const AI_WRITE = {
  id: 'L-41',
  limit: 20,
  windowS: 60,
  key: 'user',
  limitSetting: 'ai_write_per_min',
} as const;
/** TD-10 (G-26 gap): a route that starts a paid AI run fails closed (503) when the rate store is down. */
const AI_SPEND = { ...AI_WRITE, strict: true } as const;

/**
 * TB-11 professional tools (D-TB-103). `GET /conversations/:id/pro-tools` always answers, with every
 * tool off while a switch is off. Drafts are runs (`GET /ai/runs/:id` to follow one); documents are the
 * professional's own and are sent as a `document` card only with the review tick.
 */
@Controller()
export class ProToolsController {
  constructor(private readonly tools: ProToolsService) {}

  @Get('conversations/:id/pro-tools')
  @Access(PROFESSIONAL)
  @RateLimit(AI_READ)
  status(
    @CurrentUser() actor: UserActor,
    @Param('id', conversationId) id: string,
  ): Promise<ProToolsStatus> {
    return this.tools.status(actor, id);
  }

  @Post('conversations/:id/pro-tools/:tool/drafts')
  @Access(PROFESSIONAL)
  @RateLimit(AI_SPEND)
  @HttpCode(202)
  async draft(
    @CurrentUser() actor: UserActor,
    @Param('id', conversationId) id: string,
    @Param('tool', toolParam) tool: ProTool,
    @Body(new ZodPipe(StartProDraft)) body: StartProDraft,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AiRun> {
    const { run, replayed } = await this.tools.startDraft(actor, id, tool, body);
    res.setHeader('Location', `/api/v1/ai/runs/${run.id}`);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    return run;
  }

  @Post('conversations/:id/pro-documents')
  @Access(PROFESSIONAL)
  @RateLimit(AI_WRITE)
  async create(
    @CurrentUser() actor: UserActor,
    @Param('id', conversationId) id: string,
    @Body(new ZodPipe(CreateProDocument)) body: CreateProDocument,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ProDocument> {
    const { document, created } = await this.tools.createDocument(actor, id, body);
    res.status(created ? 201 : 200);
    return document;
  }

  @Get('conversations/:id/pro-documents')
  @Access(PROFESSIONAL)
  @RateLimit(AI_READ)
  async list(
    @CurrentUser() actor: UserActor,
    @Param('id', conversationId) id: string,
  ): Promise<ProDocumentList> {
    return { data: await this.tools.list(actor, id) };
  }

  @Get('pro-documents/:id')
  @Access(PROFESSIONAL)
  @RateLimit(AI_READ)
  get(@CurrentUser() actor: UserActor, @Param('id', documentId) id: string): Promise<ProDocument> {
    return this.tools.get(actor, id);
  }

  @Patch('pro-documents/:id')
  @Access(PROFESSIONAL)
  @RateLimit(AI_WRITE)
  patch(
    @CurrentUser() actor: UserActor,
    @Param('id', documentId) id: string,
    @Body(new ZodPipe(PatchProDocument)) body: PatchProDocument,
  ): Promise<ProDocument> {
    return this.tools.patch(actor, id, body);
  }

  @Delete('pro-documents/:id')
  @Access(PROFESSIONAL)
  @RateLimit(AI_WRITE)
  @HttpCode(204)
  async remove(@CurrentUser() actor: UserActor, @Param('id', documentId) id: string) {
    await this.tools.remove(actor, id);
  }

  @Post('pro-documents/:id/new-version')
  @Access(PROFESSIONAL)
  @RateLimit(AI_WRITE)
  @HttpCode(201)
  newVersion(
    @CurrentUser() actor: UserActor,
    @Param('id', documentId) id: string,
  ): Promise<ProDocument> {
    return this.tools.newVersion(actor, id);
  }

  @Post('pro-documents/:id/send')
  @Access(PROFESSIONAL)
  @RateLimit(AI_WRITE)
  async send(
    @CurrentUser() actor: UserActor,
    @Param('id', documentId) id: string,
    @Body(new ZodPipe(SendProDocument)) _body: SendProDocument,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Message> {
    const result = await this.tools.send(actor, id, key);
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }
}
