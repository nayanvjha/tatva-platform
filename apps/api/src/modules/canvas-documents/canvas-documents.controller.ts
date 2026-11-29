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
  Query,
  Res,
} from '@nestjs/common';
import {
  CanvasDocumentCreate,
  CanvasDocumentPatch,
  CanvasImport,
  CanvasFileVariant,
  CanvasImportTab,
  CanvasOpBatch,
  type CanvasImportList,
  type CanvasDocument,
  type CanvasDocumentFull,
  type CanvasDocumentList,
  type CanvasOpResult,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { MEMBER_READ, MEMBER_WRITE } from '../../common/access/policies';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { CanvasDocumentsService } from './canvas-documents.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
/** Targets set at build: reads 240, op batches 120 (one about every second while editing), others 30 a minute. */
const L_READ = { id: 'canvas.doc.read', limit: 240, windowS: 60, key: 'user' } as const;
const L_CREATE = { id: 'canvas.doc.create', limit: 30, windowS: 60, key: 'user' } as const;
const L_WRITE = { id: 'canvas.doc.write', limit: 30, windowS: 60, key: 'user' } as const;
const L_OPS = { id: 'canvas.ops', limit: 120, windowS: 60, key: 'user' } as const;
const L_IMPORT = { id: 'canvas.import', limit: 60, windowS: 60, key: 'user' } as const;
/** G-14: a board can show a few hundred pictures; 1200 reads a minute (a target). */
const L_FILE = { id: 'canvas.file', limit: 1200, windowS: 60, key: 'user' } as const;

/**
 * G-13 (API_PLAN section 5): Creative Canvas documents, beside the unrelated `GET /canvas/feed`
 * (CanvasModule, unchanged). Member routes with the web session; the role on the document comes from
 * `projectAccess` (view to read, edit to write, owner to delete).
 */
@Controller('canvas/documents')
@WebSession()
export class CanvasDocumentsController {
  constructor(private readonly docs: CanvasDocumentsService) {}

  @Get()
  @Access(MEMBER_READ)
  @RateLimit(L_READ)
  list(@CurrentUser() actor: UserActor): Promise<CanvasDocumentList> {
    return this.docs.list(actor);
  }

  @Post()
  @Access(MEMBER_WRITE)
  @RateLimit(L_CREATE)
  async create(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(CanvasDocumentCreate)) body: CanvasDocumentCreate,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CanvasDocument> {
    const r = await this.docs.create(actor, body, key);
    res.status(r.status);
    if (r.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return r.body;
  }

  @Get(':id')
  @Access(MEMBER_READ)
  @RateLimit(L_READ)
  get(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<CanvasDocumentFull> {
    return this.docs.get(actor, id);
  }

  @Patch(':id')
  @Access(MEMBER_WRITE)
  @RateLimit(L_WRITE)
  rename(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CanvasDocumentPatch)) body: CanvasDocumentPatch,
  ): Promise<CanvasDocument> {
    return this.docs.rename(actor, id, body.title);
  }

  @Delete(':id')
  @Access(MEMBER_WRITE)
  @RateLimit(L_WRITE)
  @HttpCode(204)
  async remove(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<void> {
    await this.docs.remove(actor, id);
  }

  @Post(':id/ops')
  @Access(MEMBER_WRITE)
  @RateLimit(L_OPS)
  @HttpCode(200)
  ops(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CanvasOpBatch)) body: CanvasOpBatch,
  ): Promise<CanvasOpResult> {
    return this.docs.applyBatch(actor, id, body);
  }

  @Post(':id/import')
  @Access(MEMBER_WRITE)
  @RateLimit(L_IMPORT)
  @HttpCode(201)
  importInto(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CanvasImport)) body: CanvasImport,
    @Headers('idempotency-key') key: string | undefined,
  ): Promise<CanvasOpResult> {
    return this.docs.importInto(actor, id, body, key);
  }

  /** G-14: one tab of the import panel (uploads and project assets with the canvas; the rest with the interior tools). */
  @Get(':id/import-candidates')
  @Access(MEMBER_READ)
  @RateLimit(L_READ)
  candidates(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query('tab', new ZodPipe(CanvasImportTab)) tab: CanvasImportTab,
  ): Promise<CanvasImportList> {
    return this.docs.importCandidates(actor, id, tab);
  }

  /** G-14: a picture on the document, for any viewer; rights re-checked on every read (302 to a short link). */
  @Get(':id/files/:fileId')
  @Access(MEMBER_READ)
  @RateLimit(L_FILE)
  async file(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('fileId', uuid) fileId: string,
    @Query('variant', new ZodPipe(CanvasFileVariant)) variant: CanvasFileVariant,
    @Res() res: Response,
  ): Promise<void> {
    const url = await this.docs.fileUrl(actor, id, fileId, variant);
    res.setHeader('Cache-Control', 'private, no-store');
    res.redirect(302, url);
  }
}
