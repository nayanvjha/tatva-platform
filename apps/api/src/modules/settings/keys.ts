import {
  AppVersionsSetting,
  DiscoveryLaunchSetting,
  DiscoverySearchSetting,
  DiscoveryTimeoutsSetting,
  LegacyVerificationRequirementsSetting,
  MaintenanceSetting,
  PortfolioFeaturesSetting,
  PortfolioLimitsSetting,
  VerificationRequirementsSetting,
  VerificationSlaHoursSetting,
} from '@tatva/contracts';
import { z } from 'zod';

/** Schemas for the settings keys the API reads. One entry per key, named as in 07 §8.5. */
export const SETTING = {
  maintenance: { key: 'maintenance', schema: MaintenanceSetting },
  appVersions: { key: 'app.versions', schema: AppVersionsSetting },
  essentialPurposes: { key: 'consent.essential_purposes', schema: z.array(z.string()) },
  /**
   * The verification standard (D-P7-05, D-P7-08): version `fd1-default-1` onward, or the old
   * `placeholder-1` shape. Read through `requirementsStandard()` in the verification module,
   * which turns either into slots.
   */
  verificationRequirements: {
    key: 'verification.requirements',
    schema: z.union([VerificationRequirementsSetting, LegacyVerificationRequirementsSetting]),
  },
  /** The J-08 clock in calendar hours (FND-VER-5, D-P7-38). */
  verificationSlaHours: { key: 'verification.sla_hours', schema: VerificationSlaHoursSetting },
  professionalLimits: {
    key: 'limits.professional',
    schema: z.object({ min_onboarding_images: z.number().int().min(0) }).passthrough(),
  },
  /** Images per project (L-17, 409 LIMIT_REACHED), upload size and description length (P6). */
  portfolioLimits: { key: 'limits.portfolio', schema: PortfolioLimitsSetting },
  /** Portfolio switches; `pairing` false refuses pair input (D-P6-03, D-P6-13). */
  portfolioFeatures: { key: 'features.portfolio', schema: PortfolioFeaturesSetting },
  /** pg_trgm thresholds for `POST /professionals/search` (DISCOVERY-002, seed 001). */
  discoverySearch: { key: 'discovery.search', schema: DiscoverySearchSetting },
  /** Categories listed from this many public professionals (MVP-D-085, D-P8-07, seed 006). */
  discoveryLaunch: { key: 'discovery.launch', schema: DiscoveryLaunchSetting },
  /** Statement timeout for discovery reads (DISCOVERY-017, D-P8-13, seed 006). */
  discoveryTimeouts: { key: 'discovery.timeouts', schema: DiscoveryTimeoutsSetting },
  rateLimits: {
    key: 'limits.rate',
    schema: z
      .object({
        public_default_per_ip_min: z.number().int().positive(),
        authenticated_default_per_min: z.number().int().positive(),
      })
      .passthrough(),
  },
} as const;
