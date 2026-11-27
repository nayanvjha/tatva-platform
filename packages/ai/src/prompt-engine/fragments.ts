import { ROOM_FRAGMENTS, ROOM_LOGIC_FRAGMENTS, type RoomLogicKey } from '@tatva/contracts';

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

/**
 * ARD 07: the compiler v3 fragment keys (`ai_prompts ('room_redesign','c3')`): every c2 key plus
 * the room logic lines and one line per room type. Words only, never a measurement.
 */
export const FRAGMENT_KEYS_V3 = [
  ...FRAGMENT_KEYS,
  ...ROOM_LOGIC_FRAGMENTS,
  ...ROOM_FRAGMENTS,
] as const;
export type CompilerFragmentsV3 = CompilerFragments & Record<RoomLogicKey, string>;

export const ROOM_LOGIC_TEXT: Record<RoomLogicKey, string> = {
  'logic.circulation':
    'Keep a clear walking path from the door to the window and between the seating; never block a door or a window.',
  'logic.storage':
    'Prefer built-in and vertical storage, and lofts or under-bed storage where they already exist.',
  'logic.ventilation':
    'Never block windows, ventilators or balcony doors; keep the paths for cross-ventilation open.',
  'logic.compact':
    'The room is compact: use lighter colours, fewer and lighter pieces, and wall-mounted or multi-use furniture.',
  'room.living':
    'This is a living room for family time and guests: comfortable seating around a clear centre, with a focal wall.',
  'room.bedroom_master':
    'This is a calm master bedroom: the bed is the focus, the wardrobes stay, and bedside light is soft.',
  'room.bedroom_kids':
    'This is a kids bedroom: durable, easy-clean finishes, rounded edges, and space to study and play.',
  'room.bedroom_guest':
    'This is a guest bedroom: a simple, welcoming bed, a little storage and nothing personal on display.',
  'room.kitchen_modular':
    'This is a modular kitchen: base and wall units with tall storage, the chimney above the hob stays, surfaces are easy to clean, and the counter follows the work order of storing, washing and cooking.',
  'room.dining':
    'This is a dining area: the table is the centre, with light above it and room to pull out the chairs.',
  'room.pooja':
    'This is a pooja room or corner: a dignified pooja unit in natural materials such as wood, marble or brass, soft warm light, no clutter, and the unit stays where it is.',
  'room.study_home_office':
    'This is a study or home office: a desk near daylight, a supportive chair and closed storage for papers.',
  'room.balcony':
    'This is a balcony: weather-tolerant materials, plants and compact seating; the railings and grilles stay.',
  'room.utility':
    'This is a utility area: a place to wash and dry clothes, water-tolerant floor and wall finishes, and closed storage for cleaning supplies.',
  'room.bathroom':
    'This is a bathroom: water-tolerant surfaces, good light at the mirror, and the fittings stay where they are.',
  'room.foyer':
    'This is a foyer: a clear entry with a place for shoes and keys and one welcoming focal point.',
  'room.multi_purpose':
    'This is a multi-purpose room: furniture that converts, such as a sofa-bed or a fold-down desk, with zones marked by rugs and light.',
};

export const DEFAULT_FRAGMENTS_V3: CompilerFragmentsV3 = {
  ...DEFAULT_FRAGMENTS,
  ...ROOM_LOGIC_TEXT,
};

/**
 * ARD 08: the compiler v4 fragment keys (`ai_prompts ('room_redesign','c4')`): every c3 key plus the
 * fixed reference rule. Words only.
 */
export const FRAGMENT_KEYS_V4 = [...FRAGMENT_KEYS_V3, 'references.rules'] as const;
export type CompilerFragmentsV4 = CompilerFragmentsV3 & Record<'references.rules', string>;

export const REFERENCE_RULES_TEXT =
  'The extra images are inspiration only. Use their colours, materials or furniture as described. ' +
  'Do not copy their room, walls, windows, view or objects one to one. The first image is the room ' +
  'to redesign.';

export const DEFAULT_FRAGMENTS_V4: CompilerFragmentsV4 = {
  ...DEFAULT_FRAGMENTS_V3,
  'references.rules': REFERENCE_RULES_TEXT,
};

/** The fragment map from a stored prompt row's schema, or null when it is not a full map. */
export function fragmentsFromSchema(schema: unknown): CompilerFragments | null {
  return readFragments(schema, FRAGMENT_KEYS) as CompilerFragments | null;
}

/** ARD 07: the c3 fragment map (every c2 key plus the room logic keys), or null. */
export function fragmentsV3FromSchema(schema: unknown): CompilerFragmentsV3 | null {
  return readFragments(schema, FRAGMENT_KEYS_V3) as CompilerFragmentsV3 | null;
}

/** ARD 08: the c4 fragment map (every c3 key plus the reference rule), or null. */
export function fragmentsV4FromSchema(schema: unknown): CompilerFragmentsV4 | null {
  return readFragments(schema, FRAGMENT_KEYS_V4) as CompilerFragmentsV4 | null;
}

function readFragments(schema: unknown, keys: readonly string[]): Record<string, string> | null {
  const s = schema as { kind?: unknown; fragments?: Record<string, unknown> } | null;
  if (!s || s.kind !== 'compiler_fragments' || !s.fragments) return null;
  const out: Record<string, string> = {};
  for (const k of keys) {
    const v = s.fragments[k];
    if (typeof v !== 'string' || v.length === 0) return null;
    out[k] = v;
  }
  return out;
}

/**
 * LIVE-02 (F-2, decision register 25 Nov 2026): the compiler v5 fragment keys
 * (`ai_prompts ('room_redesign','c5')`): every c4 key plus the camera rule and the sacred object
 * rules. Words only.
 */
export const FRAGMENT_KEYS_V5 = [
  ...FRAGMENT_KEYS_V4,
  'preservation.camera',
  'preservation.sacred',
  'preservation.sacred.asked',
  'preservation.sacred.named',
] as const;
export type CompilerFragmentsV5 = CompilerFragmentsV4 &
  Record<
    | 'preservation.camera'
    | 'preservation.sacred'
    | 'preservation.sacred.asked'
    | 'preservation.sacred.named',
    string
  >;

export const PRESERVATION_V5_TEXT = {
  'preservation.camera':
    'Keep the camera exactly as in the room photo: the same position, height, angle, framing, zoom and field of view, so the new picture lines up with the photo. Do not pull back, zoom in, crop, widen or turn the view. Every window and wall keeps its place, shape, size and panes; do not narrow, widen, move or cover a window, and do not add or remove walls or wall panels.',
  'preservation.sacred':
    'Religious and devotional objects are never removed, replaced, moved or restyled: deity idols and murtis, pooja units and pooja items, wall niches that hold idols, pictures of gods, diyas and lamps, bells, kalash, rangoli and similar objects stay exactly where and as they are.',
  'preservation.sacred.asked':
    "The homeowner's words mention a religious or devotional object: change it only as their words describe, with respect, and keep every other religious or devotional object exactly where and as it is.",
  'preservation.sacred.named': 'In this room photo that includes {objects}.',
} as const;

export const DEFAULT_FRAGMENTS_V5: CompilerFragmentsV5 = {
  ...DEFAULT_FRAGMENTS_V4,
  ...PRESERVATION_V5_TEXT,
};

/** LIVE-02: the c5 fragment map (every c4 key plus the camera and sacred rules), or null. */
export function fragmentsV5FromSchema(schema: unknown): CompilerFragmentsV5 | null {
  return readFragments(schema, FRAGMENT_KEYS_V5) as CompilerFragmentsV5 | null;
}

/**
 * RR-5 (chat that remembers): the compiler v6 fragment keys (`ai_prompts ('room_redesign','c6')`):
 * every c5 key plus the member's keep list from the chat ("keep the wall colour exactly the same").
 * Words only.
 */
export const FRAGMENT_KEYS_V6 = [...FRAGMENT_KEYS_V5, 'preservation.keep_list'] as const;
export type CompilerFragmentsV6 = CompilerFragmentsV5 & Record<'preservation.keep_list', string>;

export const PRESERVATION_V6_TEXT = {
  'preservation.keep_list':
    'The homeowner asked to keep these exactly as they are in the room photo, with the same colour, material, pattern, shape and place: {items}. Do not change them, even if the new style would suggest it.',
} as const;

export const DEFAULT_FRAGMENTS_V6: CompilerFragmentsV6 = {
  ...DEFAULT_FRAGMENTS_V5,
  ...PRESERVATION_V6_TEXT,
};

/** RR-5: the c6 fragment map (every c5 key plus the keep list rule), or null. */
export function fragmentsV6FromSchema(schema: unknown): CompilerFragmentsV6 | null {
  return readFragments(schema, FRAGMENT_KEYS_V6) as CompilerFragmentsV6 | null;
}

/**
 * AIA-2 (W3, W4, W5): the compiler v7 fragment keys (`ai_prompts ('room_redesign','c7')`): every c6
 * key plus the room function rules, the fixed-element rules and the framing rule. Words only, never a
 * measurement. The `{room}`, `{items}` placeholders are filled from the settings and the room reading.
 */
export const FRAGMENT_KEYS_V7 = [
  ...FRAGMENT_KEYS_V6,
  'preservation.frame',
  'preservation.function',
  'preservation.function.asked',
  'preservation.function.unknown',
  'preservation.function.room',
  'preservation.function.furniture',
  'preservation.fixed',
  'preservation.fixed.conceptual',
  'preservation.fixed.named',
] as const;
export type FragmentKeyV7 = (typeof FRAGMENT_KEYS_V7)[number];
export type CompilerFragmentsV7 = CompilerFragmentsV6 &
  Record<Exclude<FragmentKeyV7, keyof CompilerFragmentsV6>, string>;

/**
 * The c7 texts. `preservation.frame` replaces the c5 camera rule in compiler 7 (it adds the crop,
 * horizon and "nothing new from outside the frame" rules, and applies in every mode); the c5 key
 * stays in the map so the c6 rows read the same.
 */
export const PRESERVATION_V7_TEXT = {
  'preservation.frame':
    'Keep the camera exactly as in the room photo: the same position, height, angle, zoom, framing, crop and horizon line. Do not zoom out, pull back, lower, raise, turn or widen the view or show more floor, ceiling or wall; nothing new enters from outside the frame. Every window and wall keeps its place, shape, size and panes.',
  'preservation.function':
    "Keep the room's use and the kind of each main piece of furniture: a bed stays a bed, a cot a cot, desks and chairs stay desks and chairs, a wardrobe a wardrobe, a projector screen stays. Restyle them; never swap one for another kind, such as a sofa, daybed or TV unit.",
  'preservation.function.asked':
    "The homeowner's words ask to change the room's use or furniture: change only what their words describe, and keep every other main piece as the same kind of piece.",
  'preservation.function.unknown':
    'The room type was not given and the room was not read: keep the use the photo shows, such as a bedroom, a study or a classroom, with the same kinds of furniture. Never turn it into a living room unless the photo shows one.',
  'preservation.function.room': 'This room is a {room} and stays a {room}.',
  'preservation.function.furniture': 'Its main furniture is {items}.',
  'preservation.fixed':
    "Fixed elements stay exactly as they are in place, shape, size and design: doors and their style, windows with frames, grilles and bars, wall vents, wall or window AC units, ceiling fans, switchboards and sockets, mounted equipment such as projector screens and wall TVs, beams, columns and the ceiling profile. No false ceiling, cove or new ceiling lights unless the homeowner's words ask.",
  'preservation.fixed.conceptual':
    "Doors, windows with their grilles, wall vents, AC units, ceiling fans, switchboards, mounted equipment, beams, columns and the ceiling profile keep their places; only their finishes may change. No false ceiling unless the homeowner's words ask for one.",
  'preservation.fixed.named': 'Here they include {items}.',
} as const;

export const DEFAULT_FRAGMENTS_V7: CompilerFragmentsV7 = {
  ...DEFAULT_FRAGMENTS_V6,
  ...PRESERVATION_V7_TEXT,
};

/** AIA-2: the c7 fragment map (every c6 key plus the function, fixed-element and framing rules), or null. */
export function fragmentsV7FromSchema(schema: unknown): CompilerFragmentsV7 | null {
  return readFragments(schema, FRAGMENT_KEYS_V7) as CompilerFragmentsV7 | null;
}

/**
 * Compiler v8 (`ai_prompts ('room_redesign','c8')`, after AIA-1..3): every c7 key plus
 * - `preservation.strict.styled`: the strict rule for compiler 8 (replaces `preservation.strict`,
 *   which stays in the map so the c7 rows read the same): keep the furniture pieces and where they
 *   stand, and still make the room look designed in the chosen style;
 * - `preservation.soft`: strict only, what is soft and movable is restyled (bedding made, cushions,
 *   throws, rugs, curtains or blinds on the existing windows, lamps, plants, wall art) and the floor
 *   is cleared of loose clutter;
 * - `preservation.frame8` and `preservation.function8`: v7's framing and function rules in fewer
 *   words (the window rule moved into the fixed-element rule), so the longer v8 section fits the
 *   3800-character instruction;
 * - `preservation.fixed.windows`: the fixed-element rule for strict and flexible (replaces
 *   `preservation.fixed` in compiler 8): grilles and bars keep their pattern, frames their material
 *   and colour, and window or wall AC units, coolers and geysers stay;
 * - `preservation.fixed.named8`: what the reading saw, window grilles and wall appliances included.
 * Words only, never a measurement.
 */
export const FRAGMENT_KEYS_V8 = [
  ...FRAGMENT_KEYS_V7,
  'preservation.strict.styled',
  'preservation.soft',
  'preservation.frame8',
  'preservation.function8',
  'preservation.fixed.windows',
  'preservation.fixed.named8',
] as const;
export type FragmentKeyV8 = (typeof FRAGMENT_KEYS_V8)[number];
export type CompilerFragmentsV8 = CompilerFragmentsV7 &
  Record<Exclude<FragmentKeyV8, keyof CompilerFragmentsV7>, string>;

export const PRESERVATION_V8_TEXT = {
  'preservation.strict.styled':
    'Keep the architecture, every main piece of furniture and where it stands, yet make the room look designed in the chosen style, not just tidied: refinish the walls and the floor within the style.',
  'preservation.soft':
    'Restyle what is soft and movable: the bed made with styled bedding, never rumpled, cushions, a throw, a rug, curtains or blinds on the existing windows, lamps, plants and art on clear walls. Clear loose clothes, bags, cables and clutter from the floor and surfaces.',
  'preservation.frame8':
    'Keep the camera exactly as in the room photo: the same position, height, angle, zoom, framing, crop and horizon. Do not zoom out, pull back, lower, raise, turn or widen the view; nothing new enters from outside the frame.',
  'preservation.function8':
    "Keep the room's use and the kind of each main piece: a bed stays a bed, a cot a cot; desks, chairs, a wardrobe and a projector screen stay. Restyle them; never swap one for another kind, such as a sofa, daybed or TV unit.",
  'preservation.fixed.windows':
    'Fixed elements stay exactly as they are in place, shape, size and design: doors; windows with frames of the same material and colour; grilles and bars in the same pattern, arched or straight, never a plain frame, glass or shutters instead; wall vents; window and wall AC units, coolers and geysers; ceiling fans; switchboards; projector screens, wall TVs and other mounted equipment; beams, columns and the ceiling profile. No false ceiling, cove or new ceiling lights unless asked.',
  'preservation.fixed.named8': 'Here they include {items}.',
} as const;

export const DEFAULT_FRAGMENTS_V8: CompilerFragmentsV8 = {
  ...DEFAULT_FRAGMENTS_V7,
  ...PRESERVATION_V8_TEXT,
};

/** The c8 fragment map (every c7 key plus the styled strict, soft, window and appliance rules), or null. */
export function fragmentsV8FromSchema(schema: unknown): CompilerFragmentsV8 | null {
  return readFragments(schema, FRAGMENT_KEYS_V8) as CompilerFragmentsV8 | null;
}

/**
 * AIA-6 (compiler v9, `ai_prompts ('room_redesign','c9')`, after compiler 8 on staging): every c8
 * key plus
 * - `preservation.strict9`: strict keeps each main piece's type, size and place and only restyles it
 *   (finish, upholstery, cover, bedding): a fabric wardrobe never becomes a built-in, a cot stays a
 *   cot or bed, a desk a desk; the room still looks designed (replaces `preservation.strict.styled`);
 * - `preservation.flexible9`: flexible may replace a piece only with one of the same type and a
 *   similar footprint (replaces `preservation.flexible`);
 * - `preservation.soft9`: v8's soft furnishing rule in fewer words, art only on bare walls;
 * - `preservation.function9` (strict and flexible) and `preservation.function9.conceptual`
 *   (conceptual may change furniture types, the room keeps its use);
 * - `preservation.function.room9`: the room named, from the setting or the reading's room kind;
 * - `preservation.fixed.windows9`: v8's fixed-element rule (grilles, frames, wall appliances) in
 *   fewer words;
 * - `preservation.personal`, `.personal.asked`, `.personal.named`: personal and sentimental items
 *   stay like sacred objects in every mode unless the member's words name them;
 * - `preservation.keepsakes9`: v5's sacred rule and the personal rule in one sentence, used when the
 *   member's words name neither (so both fit the 3800-character instruction); `.personal.named`
 *   then names the sacred and personal objects the reading saw together;
 * - `room.bedroom9`, `room.bedroom_guest9`, `room.office9`: room logic lines without "nothing
 *   personal on display", and one for a seminar room or office the reading saw.
 * Words only, never a measurement.
 */
export const FRAGMENT_KEYS_V9 = [
  ...FRAGMENT_KEYS_V8,
  'preservation.strict9',
  'preservation.flexible9',
  'preservation.soft9',
  'preservation.function9',
  'preservation.function9.conceptual',
  'preservation.function.room9',
  'preservation.fixed.windows9',
  'preservation.personal',
  'preservation.personal.asked',
  'preservation.personal.named',
  'preservation.keepsakes9',
  'room.bedroom9',
  'room.bedroom_guest9',
  'room.office9',
] as const;
export type FragmentKeyV9 = (typeof FRAGMENT_KEYS_V9)[number];
export type CompilerFragmentsV9 = CompilerFragmentsV8 &
  Record<Exclude<FragmentKeyV9, keyof CompilerFragmentsV8>, string>;

export const PRESERVATION_V9_TEXT = {
  'preservation.strict9':
    'Keep the architecture and every main piece of furniture with the same type, size and place; only restyle it: finish, upholstery, cover or bedding. A fabric wardrobe stays freestanding, at most with a new cover, never a built-in; a cot stays a cot or bed; a desk stays a desk. Style notes on furniture mean finishes, not new pieces. Still make the room look designed: refinish the walls and floor within the style.',
  'preservation.flexible9':
    'Keep the identity of the room: the openings and the camera framing stay. Furniture may move, and a piece may be replaced only by one of the same type and a similar footprint: a bed by a bed, a freestanding wardrobe by a freestanding wardrobe, never a built-in. Finishes and decor are free to change.',
  'preservation.soft9':
    'Restyle what is soft and movable: the bed made with styled bedding, never rumpled; cushions, a throw, a rug, curtains on the existing windows, lamps, plants, art only on bare walls. Clear loose clothes, bags, cables and clutter.',
  'preservation.function9':
    "Keep the room's use and each main piece's type: a bed stays a bed, a cot a cot; desks, chairs, a wardrobe and a projector screen stay; never a sofa, daybed or TV unit instead.",
  'preservation.function9.conceptual':
    "Keep the room's use: a bedroom keeps a bed, a study or office its desks and screen. Other pieces may change type to suit the idea.",
  'preservation.function.room9': 'This is a {room}; it stays one.',
  'preservation.fixed.windows9':
    'Fixed elements stay exactly as they are: doors; windows, their frames in the same material and colour; grilles and bars in the same pattern, arched or straight, never a plain frame, glass or shutters; wall vents; window and wall AC units, coolers and geysers; ceiling fans; switchboards; projector screens, wall TVs and other mounted equipment; beams, columns and the ceiling profile. No false ceiling, cove or new ceiling lights unless asked.',
  'preservation.personal':
    "Personal and sentimental items stay exactly where and as they are, never removed, replaced, moved, covered or restyled: photo walls and collages, family photos, posters and banners, certificates, children's drawings, personal wall hangings and trophies.",
  'preservation.personal.asked':
    "The homeowner's words mention a personal item: change only what their words describe and keep every other personal item exactly as it is.",
  'preservation.personal.named': 'In this photo they include {items}.',
  'preservation.keepsakes9':
    "Religious and devotional objects and personal keepsakes stay exactly where and as they are, never removed, replaced, moved, covered or restyled: deity idols and murtis, pooja units and items, wall niches that hold idols, pictures of gods, diyas and lamps, bells, kalash and rangoli; photo walls and collages, family photos, posters and banners, certificates, children's drawings, personal wall hangings and trophies.",
  'room.bedroom9':
    'This is a bedroom: the bed is the focus, storage stays and bedside light is soft.',
  'room.bedroom_guest9': 'This is a guest bedroom: a simple, welcoming bed and a little storage.',
  'room.office9':
    'This is a seminar room or office: desks and chairs stay facing the screen, light is even, and finishes are durable and professional.',
} as const;

export const DEFAULT_FRAGMENTS_V9: CompilerFragmentsV9 = {
  ...DEFAULT_FRAGMENTS_V8,
  ...PRESERVATION_V9_TEXT,
};

/** AIA-6: the c9 fragment map (every c8 key plus the per-piece, personal-item and room rules), or null. */
export function fragmentsV9FromSchema(schema: unknown): CompilerFragmentsV9 | null {
  return readFragments(schema, FRAGMENT_KEYS_V9) as CompilerFragmentsV9 | null;
}

/**
 * AIA-7 (compiler v10, `ai_prompts ('room_redesign','c10')`, after c9 on staging): every c9 key plus
 * - `preservation.strict10`, `preservation.soft10` (strict), `preservation.frame10` (every mode),
 *   `preservation.function10` (flexible) and `preservation.keepsakes10`: c9's strict, soft
 *   furnishing, camera, function and sacred-and-personal rules in fewer words (same meaning; the
 *   strict rule now carries the "never a sofa, daybed or TV unit" line, so strict has no separate
 *   function rule), so the door and wall item rules fit the 3800-character instruction;
 * - `preservation.fixed10`: the fixed-element rule for strict and flexible, with each door kept as
 *   it is (shape, panels or flush face, covering, colour, handle; never a panelled door for a flush
 *   one) and switchboards moved to the wall item rule (replaces `preservation.fixed.windows9`);
 * - `preservation.doors.named10`: the doors the reading saw, by wall, side and covering, staying as
 *   they are (strict and flexible); `preservation.doors.named10.conceptual`: their place and size
 *   kept, the finish free (conceptual);
 * - `preservation.wall10.strict` and `preservation.wall10.flexible`: small wall-mounted and hanging
 *   items (mirrors, wall clocks, wall shelves, hooks, hanging rails, switchboards) stay in place;
 *   strict restyles only their finish, flexible may replace one with the same type and size
 *   (conceptual has no wall item rule: they may change); `preservation.wall10.named`: the ones the
 *   reading saw, at any confidence.
 * Words only, never a measurement.
 */
export const FRAGMENT_KEYS_V10 = [
  ...FRAGMENT_KEYS_V9,
  'preservation.strict10',
  'preservation.function10',
  'preservation.fixed10',
  'preservation.doors.named10',
  'preservation.doors.named10.conceptual',
  'preservation.wall10.strict',
  'preservation.wall10.flexible',
  'preservation.wall10.named',
  'preservation.frame10',
  'preservation.soft10',
  'preservation.keepsakes10',
] as const;
export type FragmentKeyV10 = (typeof FRAGMENT_KEYS_V10)[number];
export type CompilerFragmentsV10 = CompilerFragmentsV9 &
  Record<Exclude<FragmentKeyV10, keyof CompilerFragmentsV9>, string>;

export const PRESERVATION_V10_TEXT = {
  'preservation.strict10':
    'Keep the architecture and every main piece of furniture with its type, size and place; restyle only its finish, upholstery, cover or bedding: a fabric wardrobe stays freestanding, never built-in; a bed or cot never becomes a sofa, daybed or TV unit. Style notes on furniture mean finishes, not new pieces. Still make the room look designed: refinish the walls and floor in the style.',
  'preservation.function10':
    'The room keeps its use: no sofa, daybed or TV unit in place of a bed, cot, desk, chair, wardrobe or screen.',
  'preservation.fixed10':
    'Fixed elements stay exactly as they are: each door with its shape, panels or flush face, covering, colour and handle, never a panelled door for a flush one; window frames in the same material and colour; grilles and bars in the same pattern, never a plain frame, glass or shutters; vents; AC units, coolers and geysers; ceiling fans; mounted screens and TVs; beams, columns and the ceiling profile. No false ceiling, cove or new ceiling lights unless asked.',
  'preservation.doors.named10': 'Each door stays as it is now: {items}.',
  'preservation.doors.named10.conceptual':
    'The doors keep their place and size, their finish may change: {items}.',
  'preservation.wall10.strict':
    'Small wall items stay in place, same type and size, only their finish restyled: mirrors, wall clocks, wall shelves, hooks, hanging rails, switchboards.',
  'preservation.wall10.flexible':
    'Small wall items stay in place; one may be replaced only by the same type and size: mirrors, wall clocks, wall shelves, hooks, hanging rails, switchboards.',
  'preservation.wall10.named': 'Here they include {items}.',
  'preservation.frame10':
    'Keep the camera exactly as in the room photo: the same position, height, angle, zoom, framing, crop and horizon; never zoom out, pull back, lower, raise, turn or widen the view; nothing new enters from outside the frame.',
  'preservation.soft10':
    'Restyle soft, movable things: the bed made with styled bedding, never rumpled; cushions, a throw, a rug, curtains on the existing windows, lamps, plants, art only on bare walls. Clear loose clothes, bags, cables and clutter.',
  'preservation.keepsakes10':
    "Religious objects and personal keepsakes stay exactly where and as they are, never removed, replaced, moved, covered or restyled: idols, murtis, pooja units and items, idol niches, pictures of gods, diyas, bells, kalash and rangoli; photo walls and collages, family photos, posters and banners, certificates, children's drawings, wall hangings and trophies.",
} as const;

export const DEFAULT_FRAGMENTS_V10: CompilerFragmentsV10 = {
  ...DEFAULT_FRAGMENTS_V9,
  ...PRESERVATION_V10_TEXT,
};

/** AIA-7: the c10 fragment map (every c9 key plus the door and wall item rules), or null. */
export function fragmentsV10FromSchema(schema: unknown): CompilerFragmentsV10 | null {
  return readFragments(schema, FRAGMENT_KEYS_V10) as CompilerFragmentsV10 | null;
}

/**
 * T2-5 (compiler v11, `ai_prompts ('room_redesign','c11')`, after c10 on staging): every c10 key
 * plus the design knowledge words of the style section:
 * - `style11.palette` and `style11.role.*`: each palette colour's job from the core design
 *   knowledge (walls about 60%, curtains, upholstery and rugs about 30%, small accents about 10%,
 *   frames and legs, small touches); `style11.role.main_walls_kept` when the member keeps the walls;
 * - `style11.materials`, `style11.material.where` and `style11.material.local`: the concept's
 *   materials with where each goes and the local Indian option (from the material cards).
 * Words only, never a measurement or a price.
 */
export const FRAGMENT_KEYS_V11 = [
  ...FRAGMENT_KEYS_V10,
  'style11.palette',
  'style11.role.main',
  'style11.role.main_walls_kept',
  'style11.role.secondary',
  'style11.role.accent',
  'style11.role.anchor',
  'style11.role.support',
  'style11.materials',
  'style11.material.where',
  'style11.material.local',
] as const;
export type FragmentKeyV11 = (typeof FRAGMENT_KEYS_V11)[number];
export type CompilerFragmentsV11 = CompilerFragmentsV10 &
  Record<Exclude<FragmentKeyV11, keyof CompilerFragmentsV10>, string>;

export const STYLE_V11_TEXT = {
  'style11.palette': 'Colours by job: {items}.',
  'style11.role.main': 'on the walls (about 60%)',
  'style11.role.main_walls_kept': 'on the largest surfaces except the walls (about 60%)',
  'style11.role.secondary': 'on curtains, upholstery and rugs (about 30%)',
  'style11.role.accent': 'as small accents (about 10%)',
  'style11.role.anchor': 'on frames and legs',
  'style11.role.support': 'in small touches',
  'style11.materials': 'Materials: {items}.',
  'style11.material.where': 'for',
  'style11.material.local': 'as',
} as const;

export const DEFAULT_FRAGMENTS_V11: CompilerFragmentsV11 = {
  ...DEFAULT_FRAGMENTS_V10,
  ...STYLE_V11_TEXT,
};

/** T2-5: the c11 fragment map (every c10 key plus the design knowledge words), or null. */
export function fragmentsV11FromSchema(schema: unknown): CompilerFragmentsV11 | null {
  return readFragments(schema, FRAGMENT_KEYS_V11) as CompilerFragmentsV11 | null;
}

/**
 * T2 lock elements (compiler v12, `ai_prompts ('room_redesign','c12')`): every c11 key plus the
 * locks block, sent only when the member regenerates keeping locked elements of a chosen design:
 * - `locks.block`: the first picture is that design; keep `{items}` exactly (shape, colour,
 *   material, pattern, position); the locks win over the colours and materials above; change the
 *   rest to the concept's style;
 * - `locks.block_short`: the same rules in fewer words, used only when the room alone fills the limit;
 * - `locks.item.<element>`: the words for each named element (free text is quoted as it is);
 * - `locks.change` with `locks.change.*` and `locks.surface.*` (live check, 27 Nov 2026): what must
 *   visibly change, leaving out anything a lock keeps (bedding, rug, curtains, lamps, decor and wall
 *   art, a new finish on the walls and floor), so the model does not send the design back.
 * With no locks, c12 sends exactly what c11 sends.
 */
export const LOCK_ITEM_KEYS = [
  'locks.item.sofa',
  'locks.item.bed',
  'locks.item.flooring',
  'locks.item.walls',
  'locks.item.ceiling',
  'locks.item.curtains',
  'locks.item.lighting',
  'locks.item.rug',
  'locks.item.storage',
  'locks.item.table',
  'locks.item.chairs',
  'locks.item.decor',
] as const;
export const FRAGMENT_KEYS_V12 = [
  ...FRAGMENT_KEYS_V11,
  'locks.block',
  'locks.block_short',
  ...LOCK_ITEM_KEYS,
  'locks.change',
  'locks.change.bedding',
  'locks.change.rug',
  'locks.change.curtains',
  'locks.change.lamps',
  'locks.change.decor',
  'locks.change.surfaces',
  'locks.surface.walls',
  'locks.surface.floor',
] as const;
export type FragmentKeyV12 = (typeof FRAGMENT_KEYS_V12)[number];
export type CompilerFragmentsV12 = CompilerFragmentsV11 &
  Record<Exclude<FragmentKeyV12, keyof CompilerFragmentsV11>, string>;

export const LOCKS_V12_TEXT = {
  'locks.block':
    "Locked elements: the first picture is the member's chosen design for this room. Keep {items} exactly as there: the same shape, colour, material, pattern and position, never restyled, moved or replaced; they win over the colours and materials above. Change everything else to fit this concept.",
  'locks.block_short':
    'Locked, kept exactly as in the first picture (the chosen design): {items}. They win over the lines above; change the rest.',
  'locks.item.sofa': 'the sofa',
  'locks.item.bed': 'the bed and its bedding',
  'locks.item.flooring': 'the flooring',
  'locks.item.walls': 'the wall colour and finish',
  'locks.item.ceiling': 'the ceiling and its finish',
  'locks.item.curtains': 'the curtains',
  'locks.item.lighting': 'the light fittings and lamps',
  'locks.item.rug': 'the rug',
  'locks.item.storage': 'the storage units',
  'locks.item.table': 'the tables',
  'locks.item.chairs': 'the chairs',
  'locks.item.decor': 'the decor and art',
  'locks.change': 'Make the change clearly visible, never the first picture sent back: {items}.',
  'locks.change.bedding': 'new bedding, cushions and throws',
  'locks.change.rug': 'a different rug',
  'locks.change.curtains': 'new curtains',
  'locks.change.lamps': 'new lamps',
  'locks.change.decor': 'new decor and wall art',
  'locks.change.surfaces': 'a new finish on {items}',
  'locks.surface.walls': 'the walls',
  'locks.surface.floor': 'the floor',
} as const;

export const DEFAULT_FRAGMENTS_V12: CompilerFragmentsV12 = {
  ...DEFAULT_FRAGMENTS_V11,
  ...LOCKS_V12_TEXT,
};

/** T2: the c12 fragment map (every c11 key plus the locks block words), or null. */
export function fragmentsV12FromSchema(schema: unknown): CompilerFragmentsV12 | null {
  return readFragments(schema, FRAGMENT_KEYS_V12) as CompilerFragmentsV12 | null;
}
