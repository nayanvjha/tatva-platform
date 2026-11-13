import type { VastuEngineVersion } from '@tatva/design';

/**
 * BF-191 (D-BF-1917): the server switch `PLAN_VASTU_ENGINE`, read with the studio's other `PLAN_*`
 * switches in `app/site/studio/plan/page.tsx`. `v2` turns on the Vastu engine v2 findings (3 by 3
 * grid on true north, area centroid); anything else, or unset, keeps today's v1 findings, inside
 * and outside `PLAN_STUDIO_SIMPLE`, until BF-180 changes the default. The flag is removed one
 * release after BF-180.
 */
export function planVastuEngine(env: Record<string, string | undefined>): VastuEngineVersion {
  return env.PLAN_VASTU_ENGINE === 'v2' ? 'v2' : 'v1';
}
