import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ListProfessionalsQuery,
  SearchProfessionalsBody,
  type CanonicalSlug,
  type ProfessionalCount,
  type ProfessionalList,
  type ProfessionalProfile,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access } from '../../common/access/access.decorator';
import type { ActorRequest } from '../../common/access/access.guard';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { ENV, type Env } from '../../config/env';
import { DiscoveryService } from './discovery.service';
import { PublicService } from './public.service';

/**
 * L-13 (08 §1.13, DISCOVERY-018): 60 per minute per IP, one bucket shared by the list (including
 * `count_only`) and the search. The value lives in `settings.limits.rate.search_per_ip_min`.
 */
const L13 = {
  id: 'L-13',
  limit: 60,
  windowS: 60,
  key: 'ip',
  limitSetting: 'search_per_ip_min',
} as const;

/** L-14 (08 §1.13): 60 per minute per IP across the profile and project reads. */
export const L14 = {
  id: 'L-14',
  limit: 60,
  windowS: 60,
  key: 'ip',
  limitSetting: 'profile_read_per_ip_min',
} as const;

/** A10 Discovery (08 §2.5): guests and every signed-in role (MVP-D-069, DISCOVERY-016). */
@Controller('professionals')
export class DiscoveryController {
  constructor(
    private readonly discovery: DiscoveryService,
    private readonly publicReads: PublicService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Structured filters only (MVP-D-077): a `q` or any unknown key answers 400. */
  @Get()
  @Access({ realm: 'app', auth: 'optional' })
  @RateLimit(L13)
  list(
    @Query(new ZodPipe(ListProfessionalsQuery)) query: ListProfessionalsQuery,
    @Req() req: ActorRequest,
  ): Promise<ProfessionalList | ProfessionalCount> {
    return this.discovery.list(req.actor, query);
  }

  /**
   * The text travels only in this body (08 §2.5). A browser caller must come from an allowed
   * origin (D-P8-12); the native app and server rendering send no `Origin`.
   */
  @Post('search')
  @HttpCode(200)
  @Access({ realm: 'app', auth: 'optional' })
  @RateLimit(L13)
  search(
    @Body(new ZodPipe(SearchProfessionalsBody)) body: SearchProfessionalsBody,
    @Req() req: ActorRequest,
  ): Promise<ProfessionalList | ProfessionalCount> {
    const origin = req.get('origin');
    if (origin && !this.env.ADMIN_ORIGINS.includes(origin)) throw new ApiError('CSRF_REJECTED');
    return this.discovery.search(req.actor, body);
  }

  /**
   * H-32 and WEB-PROFILE (08 §2.5): public fields only, the same 404 for every unavailable cause,
   * and 301 from a previous slug (SEO-001, D-P8-18). `professionals/me` and
   * `professionals/requirements` are other controllers, registered before this one.
   */
  @Get(':slug')
  @Access({ realm: 'app', auth: 'optional' })
  @RateLimit(L14)
  async profile(
    @Param('slug') slug: string,
    @Req() req: ActorRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ProfessionalProfile | CanonicalSlug> {
    const found = await this.publicReads.profile(req.actor, slug);
    if ('canonicalSlug' in found) {
      res.status(301);
      res.setHeader('Location', `/api/v1/professionals/${found.canonicalSlug}`);
      return { canonical_slug: found.canonicalSlug };
    }
    return found;
  }
}
