import {
  Body,
  Controller,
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
  FileVariantQuery,
  type CreateFileResult,
  type FileStatus,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import type { ActorRequest } from '../../common/access/access.guard';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { FilesService } from './files.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const WRITE = { realm: 'app', auth: 'session', states: ['active'], role: 'any' } as const;

/**
 * A7 Files (08 §2.7). Create, complete, status and delete also accept the web member cookie
 * (`@WebSession()`, web AI helpers: room photos uploaded from the browser); reading a file too (Wall Studio: the web shows the member's own photos and designs).
 */
@Controller('files')
export class FilesController {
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
   * The same owner-only 5-minute signed link as `GET /files/{id}`, as JSON `{ url, expires_at }`
   * (LIVE-03): the phone loads it directly, with no redirect and no Authorization header on the
   * image request. The body is a bearer credential and is never logged.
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
  ): Promise<{ url: string; expires_at: string }> {
    const { url, expiresAt } = await this.files.signedLink(actor.userId, id, query.variant);
    res.setHeader('Cache-Control', 'private, no-store');
    return { url, expires_at: expiresAt.toISOString() };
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
