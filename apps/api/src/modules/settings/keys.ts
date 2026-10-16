import {
  AppVersionsSetting,
  MaintenanceSetting,
  PortfolioFeaturesSetting,
  PortfolioLimitsSetting,
} from '@tatva/contracts';
import { z } from 'zod';

/** Schemas for the settings keys the API reads. One entry per key, named as in 07 §8.5. */
export const SETTING = {
  maintenance: { key: 'maintenance', schema: MaintenanceSetting },
  appVersions: { key: 'app.versions', schema: AppVersionsSetting },
  essentialPurposes: { key: 'consent.essential_purposes', schema: z.array(z.string()) },
  verificationRequirements: {
    key: 'verification.requirements',
    schema: z
      .object({
        documents: z.array(
          z
            .object({
              doc_type: z.string(),
              one_of: z.array(z.string()).optional(),
              required: z.boolean(),
            })
            .passthrough(),
        ),
        references_required: z.number().int().min(0),
      })
      .passthrough(),
  },
  professionalLimits: {
    key: 'limits.professional',
    schema: z.object({ min_onboarding_images: z.number().int().min(0) }).passthrough(),
  },
  /** Images per project (L-17, 409 LIMIT_REACHED), upload size and description length (P6). */
  portfolioLimits: { key: 'limits.portfolio', schema: PortfolioLimitsSetting },
  /** Portfolio switches; `pairing` false refuses pair input (D-P6-03, D-P6-13). */
  portfolioFeatures: { key: 'features.portfolio', schema: PortfolioFeaturesSetting },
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
