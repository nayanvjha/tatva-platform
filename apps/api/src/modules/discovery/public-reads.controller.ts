import { Controller, Get, Param, Req, Res } from '@nestjs/common';
import type { HomeFeed, PortfolioProjectPublic, PublicDeliverySetting } from '@tatva/contracts';
import type { Request, Response } from 'express';
import { Access, Public } from '../../common/access/access.decorator';
import type { ActorRequest } from '../../common/access/access.guard';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { isPublicVariant } from './image-version';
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

/** L-30 style bucket for public images (MB-2, D-MB2-09): a feed page asks for about 20 at once. */
export const L30_IMAGES = {
  id: 'L-30-images',
  limit: 600,
  windowS: 60,
  key: 'ip',
  limitSetting: 'public_images_per_ip_min',
} as const;

/**
 * The web's stable image URL (D-P8-21) and, from MB-2, the cacheable delivery path (OD-04
 * option A). Visibility is checked on every request. In `stream` mode the versionless address
 * redirects to `/{fileId}/{variant}/{v}`, which answers the bytes with long immutable caching;
 * `display` and `thumb` keep the P8 302 to a signed link while they are in `legacy_302_for`.
 * In `redirect` mode every variant gets the P8 302 (the rollback switch, no deploy).
 */
@Controller('public/images')
export class PublicImagesController {
  constructor(
    private readonly publicReads: PublicService,
    private readonly settings: SettingsService,
  ) {}

  private async delivery(): Promise<PublicDeliverySetting> {
    return this.settings.get(SETTING.publicDelivery.key, SETTING.publicDelivery.schema);
  }

  @Get(':fileId/:variant')
  @Public()
  @RateLimit(L30_IMAGES)
  async image(
    @Param('fileId') fileId: string,
    @Param('variant') variant: string,
    @Res() res: Response,
  ): Promise<void> {
    if (!isPublicVariant(variant)) throw new ApiError('NOT_FOUND');
    const delivery = await this.delivery();
    res.setHeader('Cache-Control', 'no-store');
    if (delivery.mode === 'redirect' || delivery.legacy_302_for.includes(variant)) {
      res.redirect(302, await this.publicReads.signedImageLink(fileId, variant));
      return;
    }
    res.redirect(302, await this.publicReads.imageVersionPath(fileId, variant));
  }

  @Get(':fileId/:variant/:v')
  @Public()
  @RateLimit(L30_IMAGES)
  async versioned(
    @Param('fileId') fileId: string,
    @Param('variant') variant: string,
    @Param('v') v: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    if (!isPublicVariant(variant) || !VERSION.test(v)) throw new ApiError('NOT_FOUND');
    const delivery = await this.delivery();
    if (delivery.mode === 'redirect') {
      // Still checks the version, so a stale address answers 404 in both modes.
      await this.publicReads.publicImageBytes(fileId, variant, v, true);
      res.setHeader('Cache-Control', 'no-store');
      res.redirect(302, await this.publicReads.signedImageLink(fileId, variant));
      return;
    }
    const cached = req.get('if-none-match');
    const head = await this.publicReads.publicImageBytes(fileId, variant, v, true);
    res.setHeader('Cache-Control', IMMUTABLE);
    res.setHeader('ETag', head.etag);
    if (cached && cached === head.etag) {
      res.status(304).end();
      return;
    }
    const { bytes, contentType } = await this.publicReads.publicImageBytes(fileId, variant, v);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Length', String(bytes!.length));
    res.status(200).end(bytes);
  }
}

const VERSION = /^[0-9a-f]{8}$/;
/** The exact header the web proxy and the edge must keep (MB-2 acceptance 6). */
export const IMMUTABLE = 'public, max-age=31536000, immutable';
