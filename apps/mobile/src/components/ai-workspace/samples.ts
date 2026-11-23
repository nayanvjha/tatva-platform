/*
 * 02-SCREEN-SPECS.md section 1 "Sample room": the four Tatva-owned sample photos, bundled with the
 * app byte for byte from the web's `apps/web/public/wall-samples/` (957,181 bytes in total, read
 * with `ls -la` on 23 Nov 2026). Images ship with an EAS update; no new API (04B decision). A
 * sample goes in as the member's own photo through the normal intake.
 */

import bedroom from '../../../assets/workspace-samples/bedroom-panelled-headboard.jpg';
import arch from '../../../assets/workspace-samples/living-arch-serene.jpg';
import living from '../../../assets/workspace-samples/living-evening-window.jpg';
import cove from '../../../assets/workspace-samples/living-panelled-cove.jpg';
import { t, type WsKey } from './workspace-copy';

export interface WorkspaceSample {
  file: string;
  key: WsKey;
  asset: number;
}

export const WORKSPACE_SAMPLES: readonly WorkspaceSample[] = [
  {
    file: 'living-evening-window.jpg',
    key: 'ws.home.sample_living_wall',
    asset: living,
  },
  {
    file: 'bedroom-panelled-headboard.jpg',
    key: 'ws.home.sample_bedroom_wall',
    asset: bedroom,
  },
  {
    file: 'living-panelled-cove.jpg',
    key: 'ws.home.sample_panelled_wall',
    asset: cove,
  },
  {
    file: 'living-arch-serene.jpg',
    key: 'ws.home.sample_arched_wall',
    asset: arch,
  },
];

export const sampleLabel = (s: WorkspaceSample) => t(s.key);

/** The same file on the web host (fallback only, when the bundled asset cannot be read). */
export function sampleFallbackUrl(file: string): string | null {
  const origin = (process.env.EXPO_PUBLIC_PUBLIC_WEB_URL || '').replace(/\/+$/, '');
  return origin ? `${origin}/wall-samples/${file}` : null;
}
