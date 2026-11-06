import { Controller, Delete, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import type { HideResult } from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { HideService } from './hide.service';

/** Active members only: a suspended member reads but never writes (MVP-D-080); guests never hide. */
const WRITE = { realm: 'app', auth: 'session', states: ['active'], role: 'any' } as const;

/** "Not for me" and its undo: 60 per member per minute, from `limits.rate.studio_hide_per_min`. */
const L_HIDE = {
  id: 'L-HIDE',
  limit: 60,
  windowS: 60,
  key: 'user',
  limitSetting: 'studio_hide_per_min',
} as const;

const designId = new ParseUUIDPipe({
  exceptionFactory: () => new ApiError('STUDIO_DESIGN_NOT_FOUND'),
});
const ideaId = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('IDEA_NOT_FOUND') });

/** TC-6a "Not for me" on Studio designs (idea or library, D-TC-93). */
@Controller('studio/designs/:id/hide')
export class StudioHideController {
  constructor(private readonly hide: HideService) {}

  @Post()
  @Access(WRITE)
  @RateLimit(L_HIDE)
  add(@CurrentUser() actor: UserActor, @Param('id', designId) id: string): Promise<HideResult> {
    return this.hide.set(actor, 'design', id, true);
  }

  @Delete()
  @Access(WRITE)
  @RateLimit(L_HIDE)
  undo(@CurrentUser() actor: UserActor, @Param('id', designId) id: string): Promise<HideResult> {
    return this.hide.set(actor, 'design', id, false);
  }
}

/** TC-6a "Not for me" on ideas (new routes beside `GET /ideas/{id}`, D-FO-06). */
@Controller('ideas/:id/hide')
export class IdeaHideController {
  constructor(private readonly hide: HideService) {}

  @Post()
  @Access(WRITE)
  @RateLimit(L_HIDE)
  add(@CurrentUser() actor: UserActor, @Param('id', ideaId) id: string): Promise<HideResult> {
    return this.hide.set(actor, 'idea', id, true);
  }

  @Delete()
  @Access(WRITE)
  @RateLimit(L_HIDE)
  undo(@CurrentUser() actor: UserActor, @Param('id', ideaId) id: string): Promise<HideResult> {
    return this.hide.set(actor, 'idea', id, false);
  }
}
