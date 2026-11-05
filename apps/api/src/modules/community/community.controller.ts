import { Controller, Get } from '@nestjs/common';
import type { CommunityStatus } from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { CommunityService } from './community.service';

/** Guests and every signed-in role may ask, as for `GET /studio/status` (DS-05). */
const OPTIONAL = { realm: 'app', auth: 'optional' } as const;

/** The Studio status bucket: 300 per member per minute. */
const L_COMMUNITY_STATUS = {
  id: 'L-COMMUNITY',
  limit: 300,
  windowS: 60,
  key: 'user',
  limitSetting: 'studio_member_per_min',
} as const;

/** Design Studio community (community Phase 1 skeleton, D-TC-31). */
@Controller('community')
export class CommunityController {
  constructor(private readonly community: CommunityService) {}

  /**
   * The three community switches. Never 404, whatever the switches say, and kept apart from
   * `GET /app/flags`, which installed builds parse strictly (DS-05).
   */
  @Get('status')
  @Access(OPTIONAL)
  @RateLimit(L_COMMUNITY_STATUS)
  status(): Promise<CommunityStatus> {
    return this.community.status();
  }
}
