import {
  Body,
  Controller,
  Logger,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  CreateFile,
  FileVariant,
  FileVariantQuery,
  type CreateFileResult,
  type FileStatus,
} from '@tatva/contracts';
import type { Response } from 'express';
import { z } from 'zod';
import { Access, Public, WebSession } from '../../common/access/access.decorator';
import type { ActorRequest } from '../../common/access/access.guard';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { FilesService } from './files.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
/** LIVE-03: the signed content address `signedLink` hands out. */
const ContentQuery = z
  .object({
    variant: FileVariant,
    exp: z.coerce.number().int().positive(),
    sig: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
type ContentQuery = z.infer<typeof ContentQuery>;
/**
 * RR-1: what the phone saw for one of the member's own pictures: a failure (with the short native
 * error text, never an address) or, once per picture per app session, that it was drawn. Lets a
 * device result be proven from the API log. `update_id` is the running EAS update (null on the
 * embedded bundle).
 */
const RenderReport = z
  .object({
    variant: z.enum(['display', 'thumb']),
    stage: z.enum(['load_error', 'retry_exhausted', 'link_failed', 'rendered']),
    attempt: z.number().int().min(0).max(20),
    http_status: z.number().int().min(0).max(999).optional(),
    error: z.string().max(200).optional(),
    duration_ms: z.number().int().min(0).max(600_000).optional(),
    width: z.number().int().min(0).max(20_000).optional(),
    height: z.number().int().min(0).max(20_000).optional(),
    platform: z.enum(['ios', 'android', 'web']),
    app_version: z.string().max(32).optional(),
    update_id: z.string().max(64).nullable().optional(),
  })
  .strict();
type RenderReport = z.infer<typeof RenderReport>;

/**
 * RR-9: the phone's native error text is free text; an image loader can quote the address it
 * failed on. Any web address, signed path or signature parameter is removed before it is logged.
 */
export function scrubRenderError(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  return text
    .replace(/https?:\/\/\S+/gi, '[address]')
    .replace(/\S*\/files\/[0-9a-f-]{36}\/content\S*/gi, '[address]')
    .replace(/\b(sig|exp|x-amz-[a-z-]+|token|signature)=[^\s&]+/gi, '$1=[removed]');
}
const WRITE = { realm: 'app', auth: 'session', states: ['active'], role: 'any' } as const;

/**
 * A7 Files (08 §2.7). Create, complete, status and delete also accept the web member cookie
 * (`@WebSession()`, web AI helpers: room photos uploaded from the browser); reading a file too (Wall Studio: the web shows the member's own photos and designs).
 */
@Controller('files')
export class FilesController {
  private readonly reports = new Logger('FileRender');

  constructor(private readonly files: FilesService) {}

  @Post()
  @HttpCode(201)
  @Access(WRITE)
  @WebSession()
  @RateLimit({ id: 'L-16', limit: 100, windowS: 3_600, key: 'user' })
  create(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(CreateFile)) body: CreateFile,
  ): Promise<CreateFileResult> {
    return this.files.create(actor.userId, body);
  }

  @Post(':id/complete')
  @HttpCode(202)
  @Access(WRITE)
  @WebSession()
  complete(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<FileStatus> {
    return this.files.complete(actor.userId, id);
  }

  @Get(':id/status')
  @Access({
    realm: 'app',
    auth: 'session',
    states: ['active', 'suspended', 'deletion_pending'],
    role: 'any',
  })
  @WebSession()
  status(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<FileStatus> {
    return this.files.status(actor.userId, id);
  }

  /**
   * The owner's 5-minute picture link as JSON `{ url, path, expires_at }` (LIVE-03). `url` is the
   * storage link; `path` is the same picture on this API, relative to `/api/v1`, which the phone
   * loads with no Authorization header and no redirect. The body holds credentials and is never
   * logged.
   */
  @Get(':id/link')
  @Access({
    realm: 'app',
    auth: 'session',
    states: ['active', 'suspended', 'deletion_pending'],
    role: 'any',
  })
  @WebSession()
  async link(
    @CurrentUser() actor: UserActor,
    @Res({ passthrough: true }) res: Response,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(FileVariantQuery)) query: FileVariantQuery,
  ): Promise<{ url: string; path: string; expires_at: string }> {
    const { url, path, expiresAt } = await this.files.signedLink(actor.userId, id, query.variant);
    res.setHeader('Cache-Control', 'private, no-store');
    return { url, path, expires_at: expiresAt.toISOString() };
  }

  /**
   * LIVE-03: the picture bytes behind a signed `path` from `GET /files/{id}/link`. No session (an
   * image request carries no header); the signature and expiry are the credential, so a copied
   * address works only for minutes. The query string is never logged.
   */
  @Get(':id/content')
  @Public()
  @RateLimit({ id: 'L-30-files', limit: 600, windowS: 60, key: 'ip' })
  async content(
    @Res() res: Response,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(ContentQuery)) query: ContentQuery,
  ): Promise<void> {
    const { bytes, contentType, maxAgeS } = await this.files.content(
      id,
      query.variant,
      query.exp,
      query.sig,
    );
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Length', String(bytes.length));
    res.setHeader('Cache-Control', `private, max-age=${maxAgeS}`);
    res.status(200).end(bytes);
  }

  /**
   * RR-1: the phone reports a picture of the member's own that did not show, or that it was
   * drawn, so a device result is visible in the API logs (no addresses, no image contents). 404 unless it is the
   * caller's own file. 204, nothing stored.
   */
  @Post(':id/render-report')
  @HttpCode(204)
  @Access({
    realm: 'app',
    auth: 'session',
    states: ['active', 'suspended', 'deletion_pending'],
    role: 'any',
  })
  @RateLimit({ id: 'L-16-render', limit: 120, windowS: 3_600, key: 'user' })
  async renderReport(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(RenderReport)) body: RenderReport,
  ): Promise<void> {
    const file = await this.files.ownFileFacts(actor.userId, id);
    const facts = {
      file_id: id,
      purpose: file.purpose,
      moderation_status: file.moderationStatus,
      ...body,
      ...(body.error !== undefined ? { error: scrubRenderError(body.error) } : {}),
    };
    if (body.stage === 'rendered') {
      this.reports.log(
        { event: 'file_render_ok', ...facts },
        'a member picture was drawn on the device',
      );
    } else {
      this.reports.warn(
        { event: 'file_render_failed', ...facts },
        'a member picture did not show on the device',
      );
    }
  }

  /** 302 to a 5-minute signed link. The Location header is never logged (logger allow-list). */
  @Get(':id')
  @Access({ realm: 'app', auth: 'optional' })
  @WebSession()
  async read(
    @Req() req: ActorRequest,
    @Res() res: Response,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(FileVariantQuery)) query: FileVariantQuery,
  ): Promise<void> {
    const userId = req.actor?.kind === 'user' ? req.actor.userId : null;
    const url = await this.files.signedUrl(userId, id, query.variant);
    res.setHeader('Cache-Control', 'private, no-store');
    res.redirect(302, url);
  }

  @Delete(':id')
  @HttpCode(204)
  @Access(WRITE)
  @WebSession()
  remove(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<void> {
    return this.files.remove(actor.userId, id);
  }
}
