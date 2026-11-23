import {
  redesignInstruction,
  type AccessoriesLevel,
  type CameraDirection,
  type CameraHeight,
  type CameraLens,
  type ColourMood,
  type FloorMaterial,
  type FurnishingLevel,
  type GenerationSpec,
  type LightFixtures,
  type PlantsLevel,
  type PreservationMode,
  type RedesignBudget,
  type RedesignKeep,
  type TimeOfDay,
  type WallFinish,
} from '@tatva/contracts';

/**
 * ARD 03C: compiler version 1 (D-ARD-11, canonical amendment 9, review decision R-09). A pure
 * bridge from a `GenerationSpec` to the existing `redesignInstruction`: its output is returned
 * unchanged, so for the same inputs it is byte-identical to the redesign routes. The workspace
 * controls become fixed sentences from closed vocabularies only, placed inside the description
 * argument (never appended after the output); the person's own words come last. P06 replaces this
 * with the versioned compiler (c2).
 */
export const BRIDGE_COMPILER_VERSION = '1';

/** `redesignInstruction` caps the instruction at this many characters. */
export const BRIDGE_MAX_CHARS = 3800;

/** `ws.stays.conceptual_help` (04-COPY.md section 3.6): marks a broad reinterpretation. */
export const CONCEPTUAL_SENTENCE = 'A bold new idea for the room. The layout may change.';

const PRESERVATION: Record<PreservationMode, { budget: RedesignBudget; keep: RedesignKeep[] }> = {
  strict: { budget: 'moderate', keep: ['windows', 'doors', 'ceiling'] },
  flexible: { budget: 'makeover', keep: ['windows', 'doors'] },
  conceptual: { budget: 'makeover', keep: [] },
};

const TIME: Record<Exclude<TimeOfDay, 'auto'>, string> = {
  morning: 'Show the room in soft morning light.',
  daylight: 'Show the room in bright daylight.',
  golden_hour: 'Show the room in warm golden hour light.',
  evening: 'Show the room in the evening.',
  night: 'Show the room at night.',
};

const FIXTURES: Record<Exclude<LightFixtures, 'auto'>, string> = {
  off: 'Keep the lamps and light fittings switched off.',
  warm: 'Switch on warm lamps and light fittings.',
  mixed: 'Use a mix of daylight and warm lamps.',
};

const MOOD: Record<Exclude<ColourMood, 'auto'>, string> = {
  warm_neutrals: 'Use a palette of warm neutral colours.',
  cool_neutrals: 'Use a palette of cool neutral colours.',
  earthy: 'Use an earthy colour palette.',
  light_airy: 'Use a light and airy colour palette.',
  deep_moody: 'Use a deep and moody colour palette.',
  bold_accents: 'Use neutral colours with bold accent colours.',
};

const FURNISHING: Record<Exclude<FurnishingLevel, 'auto'>, string> = {
  empty: 'Leave the room empty of furniture.',
  minimal: 'Furnish the room minimally.',
  moderate: 'Furnish the room moderately.',
  full: 'Furnish the room fully.',
};

const PLANTS: Record<Exclude<PlantsLevel, 'auto'>, string> = {
  none: 'Add no plants.',
  some: 'Add a few plants.',
  lush: 'Add many lush plants.',
};

const ACCESSORIES: Record<Exclude<AccessoriesLevel, 'auto'>, string> = {
  none: 'Add no decor accessories.',
  styled: 'Style the room with decor accessories.',
};

const FLOOR: Record<FloorMaterial, string> = {
  keep: 'Keep the existing floor.',
  vitrified_tile: 'Floor: vitrified tile.',
  marble: 'Floor: marble.',
  wood: 'Floor: wood.',
  terrazzo: 'Floor: terrazzo.',
  stone: 'Floor: stone.',
  polished_concrete: 'Floor: polished concrete.',
};

const WALLS: Record<WallFinish, string> = {
  keep: 'Keep the existing wall finish.',
  paint: 'Walls: paint.',
  wallpaper: 'Walls: wallpaper.',
  wood_panelling: 'Walls: wood panelling.',
  textured_plaster: 'Walls: textured plaster.',
  stone_cladding: 'Walls: stone cladding.',
};

const DIRECTION: Record<CameraDirection, string> = {
  front: 'from the same side as the photo',
  corner_left: 'from the left corner',
  corner_right: 'from the right corner',
  left: 'from the left side',
  right: 'from the right side',
  back: 'from the opposite side',
};
const HEIGHT: Record<CameraHeight, string> = {
  low: 'from low down',
  eye: 'from eye level',
  high: 'from high up',
  top: 'from directly above',
};
const LENS: Record<CameraLens, string> = {
  wide: 'with a wide lens',
  normal: 'with a normal lens',
  close: 'close up',
};

/** The fixed sentences for every non-Auto control, in a fixed order. */
export function controlSentences(spec: GenerationSpec): string[] {
  const out: string[] = [];
  if (spec.preservation === 'conceptual') out.push(CONCEPTUAL_SENTENCE);
  if (spec.lighting.time_of_day !== 'auto') out.push(TIME[spec.lighting.time_of_day]);
  if (spec.lighting.fixtures !== 'auto') out.push(FIXTURES[spec.lighting.fixtures]);
  if (spec.colour_mood !== 'auto') out.push(MOOD[spec.colour_mood]);
  if (spec.furnishing !== 'auto') out.push(FURNISHING[spec.furnishing]);
  if (spec.plants !== 'auto') out.push(PLANTS[spec.plants]);
  if (spec.accessories !== 'auto') out.push(ACCESSORIES[spec.accessories]);
  if (spec.materials.floor) out.push(FLOOR[spec.materials.floor]);
  if (spec.materials.walls) out.push(WALLS[spec.materials.walls]);
  // Strict keeps the camera view (decision register note, prompt 02): a manual camera is ignored.
  if (spec.camera.mode === 'manual' && spec.preservation !== 'strict') {
    const c = spec.camera;
    out.push(`Show the room ${DIRECTION[c.direction]}, ${HEIGHT[c.height]}, ${LENS[c.lens]}.`);
  }
  return out;
}

export interface BridgeOutput {
  instruction: string;
  budget: RedesignBudget;
  keep: RedesignKeep[];
  /** The description argument passed to `redesignInstruction` (control sentences, then the words). */
  description: string;
}

/**
 * The instruction for one spec. `styleName` is the active style's name (null for Auto). The spec's
 * `prompt_text` has already had personal details stripped (the workspace service strips it before
 * the spec is stored, as the gateway does for every run).
 */
export function bridgeInstruction(spec: GenerationSpec, styleName: string | null): BridgeOutput {
  const { budget, keep } = PRESERVATION[spec.preservation];
  const description = [...controlSentences(spec), spec.prompt_text.trim()]
    .filter((s) => s.length > 0)
    .join(' ');
  const instruction = redesignInstruction({
    description,
    style_name: styleName,
    budget,
    keep,
    area: null,
  });
  return { instruction, budget, keep: [...keep], description };
}
