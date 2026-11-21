import { SCENE_COLOURS } from './india';

/**
 * EC-013 (D-EC-1302): simple light moods for the 3D view (spec EC-D-08, "simple warm, neutral,
 * cool scene presets in 3D"). They change only the two scene lights, never the plan, and are a
 * viewer's choice (not saved in the design). Colours and strengths are Tatva estimates for a
 * pleasant preview, not a lighting design or a lux calculation.
 */
export type LightingId = 'day' | 'warm' | 'neutral' | 'cool';

export interface LightingPreset {
  id: LightingId;
  label: string;
  /** Sky and ground colours of the hemisphere light. */
  sky: string;
  ground: string;
  sky_intensity: number;
  /** Colour and strength of the one sun light (it also casts the shadows). */
  sun: string;
  sun_intensity: number;
}

export const LIGHTING_PRESETS: readonly LightingPreset[] = [
  {
    id: 'day',
    label: 'Daylight',
    sky: SCENE_COLOURS.sky,
    ground: SCENE_COLOURS.skyGround,
    sky_intensity: 1.1,
    sun: SCENE_COLOURS.sun,
    sun_intensity: 1.6,
  },
  {
    id: 'warm',
    label: 'Warm',
    sky: '#FFE3C2',
    ground: '#8C7A62',
    sky_intensity: 0.9,
    sun: '#FFC58A',
    sun_intensity: 1.2,
  },
  {
    id: 'neutral',
    label: 'Neutral',
    sky: '#FFFFFF',
    ground: '#A8A8A8',
    sky_intensity: 1.2,
    sun: '#FFFFFF',
    sun_intensity: 1.3,
  },
  {
    id: 'cool',
    label: 'Cool',
    sky: '#E4EEFF',
    ground: '#9AA4B2',
    sky_intensity: 1.15,
    sun: '#DCE8FF',
    sun_intensity: 1.4,
  },
];

export const DEFAULT_LIGHTING: LightingId = 'day';

/** The preset for an id; anything unknown (an old saved value) is daylight. */
export function lightingPreset(id: string | null | undefined): LightingPreset {
  return LIGHTING_PRESETS.find((p) => p.id === id) ?? LIGHTING_PRESETS[0]!;
}

export const LIGHTING_COPY = {
  group: 'Light',
  note: 'A preview of the mood, not a lighting design.',
} as const;
