/**
 * ARD 06 (D-ARD-11): the fixed text pieces the compiler joins. The defaults below are also stored
 * in `ai_prompts ('room_redesign','c2').schema.fragments` (seed 063); a test keeps them equal, and no
 * fragment may state a measurement or a money figure.
 */
export const FRAGMENT_KEYS = [
  'rules.core',
  'preservation.strict',
  'preservation.flexible',
  'preservation.conceptual',
  'negative.core',
  'format.gemini',
  'format.openai-image',
  'format.fake',
] as const;
export type FragmentKey = (typeof FRAGMENT_KEYS)[number];
export type CompilerFragments = Record<FragmentKey, string>;

export const DEFAULT_FRAGMENTS: CompilerFragments = {
  'rules.core':
    'This is a home in India. Make one realistic interior photograph of the same room, as a ' +
    'photographer would take it, with natural light and believable materials.',
  'preservation.strict':
    'Keep the architecture exactly: every wall, window, door, the ceiling, the floor plan shape and ' +
    'the camera framing stay as they are, with the same number of windows and doors. Change only ' +
    'finishes, furniture, decor and lighting.',
  'preservation.flexible':
    'Keep the identity of the room: the openings and the camera framing stay, with the same number ' +
    'of windows and doors. The furniture layout, finishes and decor are free to change.',
  'preservation.conceptual':
    'This is a conceptual idea for the same room: a broad reinterpretation is allowed, but it must ' +
    'still read as this room.',
  'negative.core':
    'Do not add people, pets, text, letters, logos, brand names, price tags, measurements, floor ' +
    'plans, captions, borders or watermarks.',
  'format.gemini': 'The first image is the room photo to redesign.',
  'format.openai-image': 'The first image is the room photo to redesign.',
  'format.fake': 'The first image is the room photo to redesign.',
};

/** The fragment map from a stored prompt row's schema, or null when it is not a full map. */
export function fragmentsFromSchema(schema: unknown): CompilerFragments | null {
  const s = schema as { kind?: unknown; fragments?: Record<string, unknown> } | null;
  if (!s || s.kind !== 'compiler_fragments' || !s.fragments) return null;
  const out: Partial<CompilerFragments> = {};
  for (const k of FRAGMENT_KEYS) {
    const v = s.fragments[k];
    if (typeof v !== 'string' || v.length === 0) return null;
    out[k] = v;
  }
  return out as CompilerFragments;
}
