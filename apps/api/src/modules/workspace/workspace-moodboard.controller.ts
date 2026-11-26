import { Controller, Headers, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { WorkspaceMoodboardService } from './workspace-moodboard.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const HOMEOWNER = { realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' } as const;
const AI_WRITE = {
  id: 'L-41',
  limit: 20,
  windowS: 60,
  key: 'user',
  limitSetting: 'ai_write_per_min',
} as const;

/** T2-3: a moodboard board from one workspace concept (no AI call; 201 `{board_id}`). */
@Controller('workspace')
export class WorkspaceMoodboardController {
  constructor(private readonly moodboards: WorkspaceMoodboardService) {}

  @Post('projects/:id/concepts/:outputId/moodboard')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_WRITE)
  async create(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('outputId', uuid) outputId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ board_id: string }> {
    const result = await this.moodboards.create(actor, id, outputId, key);
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }
}
