import { Controller, Get, Param, Req, Res } from '@nestjs/common';
import type { HomeFeed, PortfolioProjectPublic } from '@tatva/contracts';
import type { Response } from 'express';
import { Access, Public } from '../../common/access/access.decorator';
import type { ActorRequest } from '../../common/access/access.guard';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { L14 } from './discovery.controller';
import { PublicService } from './public.service';

/** H-34 (08 §2.5): a published project of a verified professional, else the same 404. */
@Controller('portfolio-projects')
export class PublicProjectsController {
  constructor(private readonly publicReads: PublicService) {}

  @Get(':id')
  @Access({ realm: 'app', auth: 'optional' })
  @RateLimit(L14)
  project(@Param('id') id: string, @Req() req: ActorRequest): Promise<PortfolioProjectPublic> {
    return this.publicReads.project(id, req.actor);
  }
}

/** H-10 (08 §2.5): the homeowner's home; L-29 (the authenticated default). */
@Controller('home')
export class HomeController {
  constructor(private readonly publicReads: PublicService) {}

  @Get()
  @Access({ realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' })
  home(@CurrentUser() actor: UserActor): Promise<HomeFeed> {
    return this.publicReads.home(actor.userId);
  }
}

/**
 * The web's stable image URL (D-P8-21, PROPOSED route): checks visibility on every request and
 * answers 302 to a 5-minute signed link, so server-rendered HTML and `og:image` never hold a
 * private key or an expiring URL. L-30 (the public default).
 */
@Controller('public/images')
export class PublicImagesController {
  constructor(private readonly publicReads: PublicService) {}

  @Get(':fileId/:variant')
  @Public()
  async image(
    @Param('fileId') fileId: string,
    @Param('variant') variant: string,
    @Res() res: Response,
  ): Promise<void> {
    if (variant !== 'display' && variant !== 'thumb') throw new ApiError('NOT_FOUND');
    const url = await this.publicReads.imageLink(fileId, variant);
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, url);
  }
}
