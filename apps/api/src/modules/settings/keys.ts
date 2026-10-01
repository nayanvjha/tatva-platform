import { AppVersionsSetting, MaintenanceSetting } from '@tatva/contracts';
import { z } from 'zod';

/** Schemas for the settings keys the API reads. One entry per key, named as in 07 §8.5. */
export const SETTING = {
  maintenance: { key: 'maintenance', schema: MaintenanceSetting },
  appVersions: { key: 'app.versions', schema: AppVersionsSetting },
  essentialPurposes: { key: 'consent.essential_purposes', schema: z.array(z.string()) },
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
