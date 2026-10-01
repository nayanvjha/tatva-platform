import { Body, Controller, Delete, Get, Headers, HttpCode, Post, Req, Res } from '@nestjs/common';
import {
  DeletionRequestCreate,
  type DeletionPreview,
  type DeletionRequest,
  type DeletionRestoreResult,
} from '@tatva/contracts';
import type { Request, Response } from 'express';
import { Access } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DeletionService } from './deletion.service';

/** Account deletion and restore (08 §2.2; A-20). */
@Controller('me')
export class DeletionController {
  constructor(private readonly deletion: DeletionService) {}

  @Get('deletion-preview')
  @Access({ realm: 'app', auth: 'session', states: ['active', 'suspended'], role: 'any' })
  preview(@CurrentUser() actor: UserActor): Promise<DeletionPreview> {
    return this.deletion.preview(actor.userId);
  }

  @Post('deletion-request')
  @HttpCode(201)
  @Access({ realm: 'app', auth: 'session', states: ['active', 'suspended'], role: 'any' })
  @RateLimit({ id: 'L-11', limit: 3, windowS: 86_400, key: 'user' })
  async request(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(DeletionRequestCreate)) body: DeletionRequestCreate,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DeletionRequest> {
    const result = await this.deletion.request(
      { userId: actor.userId, ip: req.ip, userAgent: req.get('user-agent') },
      body.otp_code,
      idempotencyKey,
    );
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  /**
   * Native amendment (MVP-D-114): 200 with the rotated bearer session instead of 204 + cookie.
   * Open to restored states too, so a repeated call answers 404 as 08 specifies.
   */
  @Delete('deletion-request')
  @HttpCode(200)
  @Access({
    realm: 'app',
    auth: 'session',
    states: ['deletion_pending', 'active', 'suspended'],
    role: 'any',
  })
  restore(@CurrentUser() actor: UserActor, @Req() req: Request): Promise<DeletionRestoreResult> {
    return this.deletion.restore({
      userId: actor.userId,
      sessionId: actor.sessionId,
      ip: req.ip,
      userAgent: req.get('user-agent'),
    });
  }
}
