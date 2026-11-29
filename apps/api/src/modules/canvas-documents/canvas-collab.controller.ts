import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  CanvasCommentCreate,
  CanvasCommentPatch,
  CanvasExportCreate,
  CanvasFileVariant,
  CanvasShareCreate,
  CanvasThreadCreate,
  CanvasThreadResolve,
  CanvasVersionCreate,
  type CanvasExport,
  type CanvasPeople,
  type CanvasShareCreated,
  type CanvasShareList,
  type CanvasThread,
  type CanvasThreadList,
  type CanvasVersion,
  type CanvasVersionList,
  type CanvasVersionRestored,
  type SharedCanvas,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import type { ActorRequest } from '../../common/access/access.guard';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { MEMBER_READ, MEMBER_WRITE } from '../../common/access/policies';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { CanvasCollabService } from './canvas-collab.service';
import { CanvasExportsService } from './canvas-exports.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const versionNo = new ParseIntPipe({
  exceptionFactory: () => new ApiError('CANVAS_VERSION_NOT_FOUND'),
});
/** Targets set at build (not measured): reads as the canvas reads; writes well above a person's pace. */
const L_READ = { id: 'canvas.doc.read', limit: 240, windowS: 60, key: 'user' } as const;
const L_EXPORT = { id: 'canvas.export.create', limit: 10, windowS: 60, key: 'user' } as const;
const L_COMMENT = { id: 'canvas.comment.write', limit: 60, windowS: 60, key: 'user' } as const;
const L_SHARE = { id: 'canvas.share.create', limit: 20, windowS: 60, key: 'user' } as const;
const L_VERSION = { id: 'canvas.version.write', limit: 30, windowS: 60, key: 'user' } as const;
const L_SHARED = { id: 'canvas.shared.read', limit: 600, windowS: 60, key: 'ip' } as const;

/**
 * G-15 (API_PLAN section 5 plus the share routes, recorded as an addition): canvas versions, comment
 * threads, exports and share links. Member routes use the web session; the role on the canvas comes
 * from `projectAccess` in the services. `GET /shared/canvas/{token}` needs no sign-in.
 */
@Controller()
@WebSession()
export class CanvasCollabController {
  constructor(
    private readonly collab: CanvasCollabService,
    private readonly exportsSvc: CanvasExportsService,
  ) {}

  // Versions
  @Get('canvas/documents/:id/versions')
  @Access(MEMBER_READ)
  @RateLimit(L_READ)
  versions(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<CanvasVersionList> {
    return this.collab.listVersions(actor, id);
  }

  @Post('canvas/documents/:id/versions')
  @Access(MEMBER_WRITE)
  @RateLimit(L_VERSION)
  saveVersion(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CanvasVersionCreate)) body: CanvasVersionCreate,
  ): Promise<CanvasVersion> {
    return this.collab.saveVersion(actor, id, body);
  }

  @Post('canvas/documents/:id/versions/:n/restore')
  @Access(MEMBER_WRITE)
  @RateLimit(L_VERSION)
  @HttpCode(200)
  restore(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('n', versionNo) n: number,
  ): Promise<CanvasVersionRestored> {
    return this.collab.restore(actor, id, n);
  }

  // Comments
  @Get('canvas/documents/:id/people')
  @Access(MEMBER_READ)
  @RateLimit(L_READ)
  people(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<CanvasPeople> {
    return this.collab.listPeople(actor, id);
  }

  @Get('canvas/documents/:id/threads')
  @Access(MEMBER_READ)
  @RateLimit(L_READ)
  threads(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<CanvasThreadList> {
    return this.collab.listThreads(actor, id);
  }

  @Post('canvas/documents/:id/threads/read')
  @Access(MEMBER_READ)
  @RateLimit(L_READ)
  @HttpCode(204)
  read(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<void> {
    return this.collab.markRead(actor, id);
  }

  @Post('canvas/documents/:id/threads')
  @Access(MEMBER_WRITE)
  @RateLimit(L_COMMENT)
  newThread(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CanvasThreadCreate)) body: CanvasThreadCreate,
  ): Promise<CanvasThread> {
    return this.collab.createThread(actor, id, body);
  }

  @Post('canvas/threads/:id/comments')
  @Access(MEMBER_WRITE)
  @RateLimit(L_COMMENT)
  reply(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CanvasCommentCreate)) body: CanvasCommentCreate,
  ): Promise<CanvasThread> {
    return this.collab.reply(actor, id, body);
  }

  @Post('canvas/threads/:id/resolve')
  @Access(MEMBER_WRITE)
  @RateLimit(L_COMMENT)
  @HttpCode(200)
  resolve(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CanvasThreadResolve)) body: CanvasThreadResolve,
  ): Promise<CanvasThread> {
    return this.collab.resolve(actor, id, body.resolved);
  }

  @Patch('canvas/comments/:id')
  @Access(MEMBER_WRITE)
  @RateLimit(L_COMMENT)
  edit(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CanvasCommentPatch)) body: CanvasCommentPatch,
  ): Promise<CanvasThread> {
    return this.collab.editComment(actor, id, body.body);
  }

  @Delete('canvas/comments/:id')
  @Access(MEMBER_WRITE)
  @RateLimit(L_COMMENT)
  @HttpCode(204)
  remove(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<void> {
    return this.collab.deleteComment(actor, id);
  }

  // Exports
  @Post('canvas/documents/:id/exports')
  @Access(MEMBER_WRITE)
  @RateLimit(L_EXPORT)
  @HttpCode(202)
  exportCanvas(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CanvasExportCreate)) body: CanvasExportCreate,
  ): Promise<CanvasExport> {
    return this.exportsSvc.create(actor, id, body);
  }

  @Get('canvas/exports/:id')
  @Access(MEMBER_READ)
  @RateLimit(L_READ)
  readExport(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<CanvasExport> {
    return this.exportsSvc.read(actor, id);
  }

  @Post('canvas/exports/:id/cancel')
  @Access(MEMBER_WRITE)
  @RateLimit(L_EXPORT)
  @HttpCode(200)
  cancelExport(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<CanvasExport> {
    return this.exportsSvc.cancel(actor, id);
  }

  // Share links
  @Get('canvas/documents/:id/shares')
  @Access(MEMBER_READ)
  @RateLimit(L_READ)
  shares(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<CanvasShareList> {
    return this.collab.listShares(actor, id);
  }

  @Post('canvas/documents/:id/shares')
  @Access(MEMBER_WRITE)
  @RateLimit(L_SHARE)
  share(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CanvasShareCreate)) body: CanvasShareCreate,
  ): Promise<CanvasShareCreated> {
    return this.collab.createShare(actor, id, body);
  }

  @Delete('canvas/shares/:id')
  @Access(MEMBER_WRITE)
  @RateLimit(L_SHARE)
  @HttpCode(204)
  revoke(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<void> {
    return this.collab.revokeShare(actor, id);
  }

  /** No sign-in. A bad, expired or revoked token gets the same 404 CANVAS_SHARE_REVOKED. */
  @Get('shared/canvas/:token')
  @Access({ realm: 'app', auth: 'optional' })
  @RateLimit(L_SHARED)
  shared(@Req() req: ActorRequest, @Param('token') token: string): Promise<SharedCanvas> {
    return this.collab.shared(token, req.actor?.kind === 'user' ? req.actor.userId : null);
  }

  @Get('shared/canvas/:token/files/:fileId')
  @Access({ realm: 'app', auth: 'optional' })
  @RateLimit(L_SHARED)
  async sharedFile(
    @Param('token') token: string,
    @Param('fileId', uuid) fileId: string,
    @Query('variant', new ZodPipe(CanvasFileVariant)) variant: CanvasFileVariant,
    @Res() res: Response,
  ): Promise<void> {
    const url = await this.collab.sharedFile(token, fileId, variant);
    res.setHeader('Cache-Control', 'private, no-store');
    res.redirect(302, url);
  }

  /** A signed-in member with a comment link may start threads and reply; never mention or edit. */
  @Post('shared/canvas/:token/threads')
  @Access(MEMBER_WRITE)
  @RateLimit(L_COMMENT)
  async sharedThread(
    @CurrentUser() actor: UserActor,
    @Param('token') token: string,
    @Body(new ZodPipe(CanvasThreadCreate)) body: CanvasThreadCreate,
  ): Promise<CanvasThread> {
    const doc = await this.collab.sharedDocument(token);
    return this.collab.createThread(actor, doc.id, body, token);
  }

  @Post('shared/canvas/:token/threads/:id/comments')
  @Access(MEMBER_WRITE)
  @RateLimit(L_COMMENT)
  sharedReply(
    @CurrentUser() actor: UserActor,
    @Param('token') token: string,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CanvasCommentCreate)) body: CanvasCommentCreate,
  ): Promise<CanvasThread> {
    return this.collab.reply(actor, id, body, token);
  }
}
