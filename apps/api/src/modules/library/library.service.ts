import { Injectable } from '@nestjs/common';
import type { LibraryStatus } from '@tatva/contracts';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

/**
 * The content library (community Phase 1 skeleton, D-TC-32). Today it only reads the switches the
 * library console depends on; sources, licences, assets and the import job arrive in Phase 3.
 */
@Injectable()
export class LibraryService {
  constructor(private readonly settings: SettingsService) {}

  async status(): Promise<LibraryStatus> {
    const [licensed, studio, community] = await Promise.all([
      this.settings.get(SETTING.licensedContent.key, SETTING.licensedContent.schema),
      this.settings.get(SETTING.studioFeatures.key, SETTING.studioFeatures.schema),
      this.settings.get(SETTING.communityFeatures.key, SETTING.communityFeatures.schema),
    ]);
    return {
      licensed_content: licensed.enabled,
      studio: studio.enabled,
      community: community.enabled,
    };
  }
}
