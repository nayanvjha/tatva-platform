import { Injectable } from '@nestjs/common';
import type { CommunityStatus } from '@tatva/contracts';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

/**
 * Design Studio community (community Phase 1 skeleton, D-TC-31). Today it only reads the three
 * switches; posts, likes, comments, follows and profiles arrive in later phases and append here.
 */
@Injectable()
export class CommunityService {
  constructor(private readonly settings: SettingsService) {}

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
