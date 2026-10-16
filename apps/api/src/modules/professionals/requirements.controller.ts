import { Controller, Get, Header } from '@nestjs/common';
import type { VerificationRequirements } from '@tatva/contracts';
import { Public } from '../../common/access/access.decorator';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { p01Requirements, requirementsStandard } from '../verification/requirements';

/**
 * P-01 Professional intro: the verification requirements as configured (FND-VER-1, MVP-D-009
 * pending), so the list on the intro follows the setting. Public: it holds no personal data.
 * Either setting shape is read (D-P7-08); the answer keeps the P-01 shape the app reads.
 */
@Controller('professionals')
export class RequirementsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('requirements')
  @Public()
  @Header('Cache-Control', 'public, max-age=60')
  async requirements(): Promise<VerificationRequirements> {
    const [verification, limits] = await Promise.all([
      this.settings.get(
        SETTING.verificationRequirements.key,
        SETTING.verificationRequirements.schema,
      ),
      this.settings.get(SETTING.professionalLimits.key, SETTING.professionalLimits.schema),
    ]);
    return p01Requirements(requirementsStandard(verification), limits.min_onboarding_images);
  }
}
