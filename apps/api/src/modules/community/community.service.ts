import { Injectable } from '@nestjs/common';
import type { CommunityStatus } from '@tatva/contracts';
import { ApiError } from '../../common/errors/api-error';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

/**
 * Design Studio community (community Phase 1 skeleton, D-TC-31). Today it only reads the three
 * switches; posts, likes, comments, follows and profiles arrive in later phases and append here.
 */
@Injectable()
export class CommunityService {
  constructor(private readonly settings: SettingsService) {}

  /** 404 `COMMUNITY_DISABLED` while `features.community` is off (conventions 3.2). */
  async assertOn(): Promise<void> {
    const flag = await this.settings.get(
      SETTING.communityFeatures.key,
      SETTING.communityFeatures.schema,
    );
    if (!flag.enabled) throw new ApiError('COMMUNITY_DISABLED');
  }

  /** The three switches through the settings cache (60 s); booleans only. */
  async status(): Promise<CommunityStatus> {
    const [community, foryou, web] = await Promise.all([
      this.settings.get(SETTING.communityFeatures.key, SETTING.communityFeatures.schema),
      this.settings.get(SETTING.studioForYouFeatures.key, SETTING.studioForYouFeatures.schema),
      this.settings.get(SETTING.studioWebFeatures.key, SETTING.studioWebFeatures.schema),
    ]);
    return { enabled: community.enabled, foryou: foryou.enabled, web: web.enabled };
  }
}
