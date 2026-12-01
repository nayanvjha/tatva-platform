import { z } from './zod';
import { AiRunErrorCode, AiRunStatus, type AiStage } from './ai';
import { RoomType } from './portfolio';
import { RedesignVersion } from './redesign-versions';
import {
  type FindingConfidence,
  RoomFindingDetails,
  RoomProvenance,
  RoomReadingV3,
  RoomReadingV3Edits,
  readingPartlyRead,
} from './room-photos';
import { WorkspaceRoomType } from './room-types';
import { StyleSlug } from './style-specs';

/**
 * ARD 03C: the AI Redesign workspace (code name `workspace`, D-ARD-01). A workspace project is a
 * `design_projects` row with `kind = 'workspace'` (D-ARD-02). Names are the canonical list in
 * `TATVA-DOCS/AI-ROOM-DESIGN-ENGINE/05-ARCHITECTURE/03-CANONICAL-NAMES.md`; option values come from
 * `04-PRODUCT-SPEC/02-SCREEN-SPECS.md` section 3 (prompt 02 wins where it fixed a list).
 *
 * The settings draft (`WorkspaceSettings`) is what the screens edit; the `GenerationSpec` is the
 * frozen, fully resolved request a generation stores in `workspace_specs`. The describe box is
 * `settings.prompt` and `spec.prompt_text` (decision register note, prompt 02).
 */

const id = z.uuid();
const isoInstant = z.iso.datetime({ offset: false });

/** `ai.workspace.prompt_max_chars` default (seed 053); the server applies the stored value. */
export const WORKSPACE_PROMPT_MAX = 1000;
/** `ai.workspace.max_concepts` default (seed 053). */
export const WORKSPACE_MAX_CONCEPTS = 4;
/** `ai.workspace.max_references` default (seed 053). */
export const WORKSPACE_MAX_REFERENCES = 3;
/** A seed is a whole number of up to 15 digits (`ws.fine.seed.invalid`). */
export const WORKSPACE_SEED_MAX = 999_999_999_999_999;
export const GENERATION_SPEC_VERSION = 1;

// ---- closed vocabularies -----------------------------------------------------------------------

/** D-ARD-13: what stays. Strict is the default (decision register note, prompt 02). */
export const PreservationMode = z.enum(['strict', 'flexible', 'conceptual']);
export type PreservationMode = z.infer<typeof PreservationMode>;

export const TimeOfDay = z.enum(['auto', 'morning', 'daylight', 'golden_hour', 'evening', 'night']);
export type TimeOfDay = z.infer<typeof TimeOfDay>;
export const LightFixtures = z.enum(['auto', 'off', 'warm', 'mixed']);
export type LightFixtures = z.infer<typeof LightFixtures>;

/** R-05: the two prompt 02 rows `lighting.time_of_day` and `lighting.fixtures`. */
export const LightingChoice = z
  .object({ time_of_day: TimeOfDay, fixtures: LightFixtures })
  .strict();
export type LightingChoice = z.infer<typeof LightingChoice>;

/** R-05: the Colour mood row (P07 preferences use the same words). */
export const ColourMood = z.enum([
  'auto',
  'warm_neutrals',
  'cool_neutrals',
  'earthy',
  'light_airy',
  'deep_moody',
  'bold_accents',
]);
export type ColourMood = z.infer<typeof ColourMood>;

export const FurnishingLevel = z.enum(['auto', 'empty', 'minimal', 'moderate', 'full']);
export type FurnishingLevel = z.infer<typeof FurnishingLevel>;
export const PlantsLevel = z.enum(['auto', 'none', 'some', 'lush']);
export type PlantsLevel = z.infer<typeof PlantsLevel>;
/** The "Decor" row. */
export const AccessoriesLevel = z.enum(['auto', 'none', 'styled']);
export type AccessoriesLevel = z.infer<typeof AccessoriesLevel>;

/** Floor row; null means Auto. */
export const FloorMaterial = z.enum([
  'keep',
  'vitrified_tile',
  'marble',
  'wood',
  'terrazzo',
  'stone',
  'polished_concrete',
]);
export type FloorMaterial = z.infer<typeof FloorMaterial>;
/** Walls row; null means Auto. */
export const WallFinish = z.enum([
  'keep',
  'paint',
  'wallpaper',
  'wood_panelling',
  'textured_plaster',
  'stone_cladding',
]);
export type WallFinish = z.infer<typeof WallFinish>;

export const MaterialsChoice = z
  .object({ floor: FloorMaterial.nullable(), walls: WallFinish.nullable() })
  .strict();
export type MaterialsChoice = z.infer<typeof MaterialsChoice>;

export const CameraDirection = z.enum([
  'front',
  'corner_left',
  'corner_right',
  'left',
  'right',
  'back',
]);
export type CameraDirection = z.infer<typeof CameraDirection>;
export const CameraHeight = z.enum(['low', 'eye', 'high', 'top']);
export type CameraHeight = z.infer<typeof CameraHeight>;
export const CameraLens = z.enum(['wide', 'normal', 'close']);
export type CameraLens = z.infer<typeof CameraLens>;

export const CameraChoice = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('auto') }).strict(),
  z
    .object({
      mode: z.literal('manual'),
      direction: CameraDirection,
      height: CameraHeight,
      lens: CameraLens,
    })
    .strict(),
]);
export type CameraChoice = z.infer<typeof CameraChoice>;

export const ReferenceRole = z.enum([
  'style',
  'colour',
  'material',
  'furniture',
  'lighting',
  'layout',
]);
export type ReferenceRole = z.infer<typeof ReferenceRole>;

const Hex = z.string().regex(/^#[0-9a-f]{6}$/);
/** A material word as a tag slug (lower case words joined by hyphens), as the reading uses. */
const MaterialSlug = z
  .string()
  .min(1)
  .max(60)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const DesignLine = z.string().trim().min(1).max(60);

/**
 * ARD 07: a cite path into the concept direction, the style spec, the room logic or the project
 * preferences, e.g. `direction.palette[1]`, `direction.materials`, `style.indian_context[0]`,
 * `room.storage`, `preferences.liked_materials`. `direction` alone marks a line written before 07.
 * ARD 08: `reference[n].palette` (and the other reading fields) cites the n-th usable reference.
 */
export const CitePath = z
  .string()
  .max(60)
  .regex(/^(direction|style|room|preferences|reference\[[0-2]\])(\.[a-z_]+(\[[0-9]\])?)?$/);
export type CitePath = z.infer<typeof CitePath>;
/** The 07 cite pattern, frozen in the stored `design_spec p2` schema (seed 064; a test keeps them equal). */
const CitePathP2 = z
  .string()
  .max(60)
  .regex(/^(direction|style|room|preferences)(\.[a-z_]+(\[[0-9]\])?)?$/);

/** ARD 07: one grounded "Why this design" line and what it cites (1 to 3 paths). */
export const ExplanationLine = z
  .object({
    text: z.string().trim().min(1).max(160),
    cites: z.array(CitePath).min(1).max(3),
  })
  .strict();
export type ExplanationLine = z.infer<typeof ExplanationLine>;

/** A stored why line: a grounded line, or a 06 plain string (wrapped on read). */
const WhyLine = z.union([ExplanationLine, z.string().trim().min(1).max(160)]);

/** ARD 07: reads stored why lines; 06 strings become `{ text, cites: ['direction'] }`. */
export function toExplanationLines(
  why: readonly (string | ExplanationLine)[] | undefined | null,
): ExplanationLine[] {
  return (why ?? []).map((w) => (typeof w === 'string' ? { text: w, cites: ['direction'] } : w));
}

/**
 * R-06: a named concept direction. ARD 06 adds the design fields as optional additions (03C's
 * fields keep their names); `DesignSpecOutput` requires them.
 */
export const ConceptDirection = z
  .object({
    index: z.number().int().min(1).max(4),
    label: z.string().trim().min(2).max(32),
    emphasis: z.string().trim().max(200).optional(),
    /** P07 fills real style specs; null until then. */
    style_slug: z.string().max(80).nullable().optional(),
    palette: z.array(Hex).min(3).max(6).optional(),
    materials: z.array(MaterialSlug).min(2).max(6).optional(),
    furniture_language: z.array(DesignLine).min(1).max(4).optional(),
    lighting: z.array(DesignLine).min(1).max(3).optional(),
    /**
     * "Why this design" lines. ARD 07: each is an `ExplanationLine` that cites where it comes from;
     * specs stored by 06 hold plain strings, which readers wrap with `toExplanationLines`.
     */
    why: z.array(WhyLine).min(1).max(4).optional(),
  })
  .strict();
export type ConceptDirection = z.infer<typeof ConceptDirection>;

/** ARD 06: a direction with every design field present (what the brief step must return). */
export const ConceptDesign = z
  .object({
    index: z.number().int().min(1).max(4),
    label: z.string().trim().min(2).max(32),
    emphasis: z.string().trim().max(200).optional(),
    style_slug: z.string().max(80).nullable(),
    palette: z.array(Hex).min(3).max(6),
    materials: z.array(MaterialSlug).min(2).max(6),
    furniture_language: z.array(DesignLine).min(1).max(4),
    lighting: z.array(DesignLine).min(1).max(3),
    /** ARD 07: grounded lines (the brief prompt p2 asks for cites). */
    why: z.array(ExplanationLine).min(1).max(4),
  })
  .strict();
export type ConceptDesign = z.infer<typeof ConceptDesign>;

/** ARD 06 brief prompt p1: plain why strings (kept so the stored p1 schema stays equal). */
const ConceptDesignP1 = ConceptDesign.extend({
  why: z.array(z.string().trim().min(1).max(160)).min(1).max(4),
}).strict();

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x) => b.includes(x));

/**
 * ARD 06: whether two directions are visibly different: they differ in at least two of (the first
 * two palette hexes, the top three materials, the furniture language).
 */
export function directionsDiffer(a: ConceptDesign, b: ConceptDesign): boolean {
  let differences = 0;
  if (!sameSet(a.palette.slice(0, 2), b.palette.slice(0, 2))) differences += 1;
  if (!sameSet(a.materials.slice(0, 3), b.materials.slice(0, 3))) differences += 1;
  if (
    !sameSet(
      a.furniture_language.map((f) => f.toLowerCase()),
      b.furniture_language.map((f) => f.toLowerCase()),
    )
  )
    differences += 1;
  return differences >= 2;
}

/** ARD 06: labels unique, palettes not identical, and every pair of concepts distinct. */
export function conceptsDistinct(concepts: readonly ConceptDesign[]): boolean {
  const labels = concepts.map((c) => c.label.toLowerCase());
  if (new Set(labels).size !== labels.length) return false;
  for (let i = 0; i < concepts.length; i++) {
    for (let j = i + 1; j < concepts.length; j++) {
      const a = concepts[i]!;
      const b = concepts[j]!;
      if (a.palette.join() === b.palette.join()) return false;
      if (!directionsDiffer(a, b)) return false;
    }
  }
  return true;
}

/**
 * ARD 06: what the `design_spec` brief step returns (one direction per concept). The code copies
 * the preservation mode, room type, concept count and keep list; the model never decides them.
 */
export const DesignSpecOutput = z
  .object({
    concepts: z.array(ConceptDesign).min(2).max(4),
    explanation_summary: z.string().trim().max(300),
    flags: z.object({ injection_suspected: z.boolean() }).strict(),
  })
  .strict()
  .refine((o) => conceptsDistinct(o.concepts), { message: 'concepts_not_distinct' });
export type DesignSpecOutput = z.infer<typeof DesignSpecOutput>;

/** The JSON schema stored in `ai_prompts ('design_spec','p1').schema` (seed 063; tests keep them equal). */
export const DESIGN_SPEC_OUTPUT_JSON_SCHEMA = z.toJSONSchema(
  z
    .object({
      concepts: z.array(ConceptDesignP1).min(2).max(4),
      explanation_summary: z.string().trim().max(300),
      flags: z.object({ injection_suspected: z.boolean() }).strict(),
    })
    .strict(),
);

/** ARD 07: the JSON schema of `ai_prompts ('design_spec','p2').schema` (seed 064; tests keep them equal). */
export const DESIGN_SPEC_OUTPUT_JSON_SCHEMA_P2 = z.toJSONSchema(
  z
    .object({
      concepts: z
        .array(
          ConceptDesign.extend({
            why: z
              .array(
                z
                  .object({
                    text: z.string().trim().min(1).max(160),
                    cites: z.array(CitePathP2).min(1).max(3),
                  })
                  .strict(),
              )
              .min(1)
              .max(4),
          }).strict(),
        )
        .min(2)
        .max(4),
      explanation_summary: z.string().trim().max(300),
      flags: z.object({ injection_suspected: z.boolean() }).strict(),
    })
    .strict(),
);

/** ARD 06 (21b): `POST /workspace/projects/:id/prompt-assist` body. */
export const PromptAssistRequest = z
  .object({ prompt: z.string().trim().min(1).max(WORKSPACE_PROMPT_MAX) })
  .strict();
export type PromptAssistRequest = z.infer<typeof PromptAssistRequest>;

/** ARD 06 (21b): the rewritten words (the server applies `ai.workspace.prompt_max_chars`). */
export const PromptAssistResponse = z
  .object({ prompt: z.string().max(WORKSPACE_PROMPT_MAX) })
  .strict();
export type PromptAssistResponse = z.infer<typeof PromptAssistResponse>;

/** The model's answer for prompt-assist (`ai_prompts ('design_spec','a1').schema`). */
export const PromptAssistOutput = z
  .object({
    prompt: z.string().trim().min(1).max(WORKSPACE_PROMPT_MAX),
    flags: z.object({ injection_suspected: z.boolean() }).strict(),
  })
  .strict();
export type PromptAssistOutput = z.infer<typeof PromptAssistOutput>;
export const PROMPT_ASSIST_OUTPUT_JSON_SCHEMA = z.toJSONSchema(PromptAssistOutput);

const PromptText = z
  .string()
  .trim()
  .max(WORKSPACE_PROMPT_MAX)
  .refine((s) => !/[<>]/.test(s), { message: 'no_markup' });

const Seed = z.number().int().min(0).max(WORKSPACE_SEED_MAX).nullable();
const Concepts = z.number().int().min(1).max(WORKSPACE_MAX_CONCEPTS);

// ---- ARD 08: member reference pictures --------------------------------------------------------

/** ARD 08: the order references are sent and described in (catalogue products always come first). */
export const REFERENCE_ROLE_ORDER: readonly ReferenceRole[] = [
  'style',
  'colour',
  'material',
  'furniture',
  'lighting',
  'layout',
];

const RefTag = z
  .string()
  .min(1)
  .max(60)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
export const RefView = z.enum(['wide', 'close', 'corner', 'straight_on', 'top_down', 'detail']);
export type RefView = z.infer<typeof RefView>;
export const RefHeight = z.enum(['low', 'eye_level', 'high']);
export type RefHeight = z.infer<typeof RefHeight>;
export const ReferenceRefusal = z.enum(['person', 'document', 'not_an_interior']);
export type ReferenceRefusal = z.infer<typeof ReferenceRefusal>;

/**
 * ARD 08: what Tatva read from one member inspiration picture (`reference_analysis`, Claude). Words
 * and colours only: never a place, a person, a brand, a designer, a shop, a measurement or a price.
 * The compiler uses these fields, never the picture's own words (`notes` stay out of instructions).
 */
export const ReferenceAnalysis = z
  .object({
    palette: z.array(Hex).min(2).max(6),
    materials: z.array(RefTag).max(6),
    furniture: z.array(RefTag).max(8),
    lighting: z.array(RefTag).max(3),
    style_words: z.array(RefTag).max(4),
    style_match: StyleSlug.nullable(),
    composition: z.object({ view: RefView, height: RefHeight }).strict(),
    mood: z.array(RefTag).max(3),
    contains_people: z.boolean(),
    contains_text: z.boolean(),
    contains_logo_or_brand: z.boolean(),
    refusal: ReferenceRefusal.nullable(),
    notes: z.array(z.string().max(120)).max(3),
    flags: z.object({ injection_suspected: z.boolean() }).strict(),
  })
  .strict();
export type ReferenceAnalysis = z.infer<typeof ReferenceAnalysis>;

/** ARD 08: one `reference_analysis` run's answer, one item per picture in the order sent (1 to 3). */
export const ReferenceAnalysisRun = z
  .object({
    items: z
      .array(z.object({ file_id: id, analysis: ReferenceAnalysis }).strict())
      .min(1)
      .max(WORKSPACE_MAX_REFERENCES),
  })
  .strict();
export type ReferenceAnalysisRun = z.infer<typeof ReferenceAnalysisRun>;

/** The JSON schema of one analysis (tests keep it equal to the export). */
export const REFERENCE_ANALYSIS_JSON_SCHEMA = z.toJSONSchema(ReferenceAnalysis);
/** The JSON schema stored in `ai_prompts ('reference_analysis','p1').schema` (array form, seed 065). */
export const REFERENCE_ANALYSIS_RUN_JSON_SCHEMA = z.toJSONSchema(ReferenceAnalysisRun);

/**
 * A reference in a spec. 03C stored `{ reference_id, role }`; ARD 08 freezes the picture's file and
 * its reading at generation time, and whether it went to the image service as a picture (`as_image`)
 * or as words only. The server fills it from the project's ready references; a draft's own list is
 * not used.
 */
export const SpecReference = z
  .object({
    reference_id: id,
    role: ReferenceRole,
    file_id: id.optional(),
    analysis: ReferenceAnalysis.optional(),
    as_image: z.boolean().optional(),
  })
  .strict();
export type SpecReference = z.infer<typeof SpecReference>;

/** `POST /workspace/projects/:id/references`. */
export const AddWorkspaceReference = z.object({ file_id: id, role: ReferenceRole }).strict();
export type AddWorkspaceReference = z.infer<typeof AddWorkspaceReference>;

/**
 * `PATCH /workspace/projects/:id/references/:refId`: change the role (no new reading), or read a
 * failed picture again (`retry: true`, a new `reference_analysis` run). At least one key.
 */
export const PatchWorkspaceReference = z
  .object({ role: ReferenceRole.optional(), retry: z.literal(true).optional() })
  .strict()
  .refine((b) => b.role !== undefined || b.retry !== undefined, { message: 'nothing_to_change' });
export type PatchWorkspaceReference = z.infer<typeof PatchWorkspaceReference>;

/** References in the order they are sent and described: role order, then oldest first. */
export function sortReferences<T extends { role: ReferenceRole; created_at?: string }>(
  refs: readonly T[],
): T[] {
  return [...refs].sort(
    (a, b) =>
      REFERENCE_ROLE_ORDER.indexOf(a.role) - REFERENCE_ROLE_ORDER.indexOf(b.role) ||
      (a.created_at ?? '').localeCompare(b.created_at ?? ''),
  );
}

// ---- ARD 07: preferences and Vastu ----------------------------------------------------------

const StyleRef = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

/**
 * ARD 07: what Tatva learned for this project (per project only, never across projects). Keeping a
 * concept adds its style and top two materials; "Wrong style" feedback adds a disliked style; the
 * person can remove any chip or clear it all. `colour_mood` uses the Colour mood words, without Auto.
 */
export const WorkspacePreferences = z
  .object({
    liked_styles: z.array(StyleRef).max(5),
    disliked_styles: z.array(StyleRef).max(5),
    liked_materials: z.array(MaterialSlug).max(8),
    avoid_materials: z.array(MaterialSlug).max(8),
    colour_mood: ColourMood.exclude(['auto']).nullable(),
    updated_at: isoInstant,
  })
  .strict();
export type WorkspacePreferences = z.infer<typeof WorkspacePreferences>;

/** The preferences frozen into a generation spec (no time stamp). */
export const SpecPreferences = WorkspacePreferences.omit({ updated_at: true }).strict();
export type SpecPreferences = z.infer<typeof SpecPreferences>;

export const EMPTY_PREFERENCES: SpecPreferences = {
  liked_styles: [],
  disliked_styles: [],
  liked_materials: [],
  avoid_materials: [],
  colour_mood: null,
};

/** Whether a project has learned anything. */
export function preferencesEmpty(p: SpecPreferences | null | undefined): boolean {
  return (
    !p ||
    (p.liked_styles.length === 0 &&
      p.disliked_styles.length === 0 &&
      p.liked_materials.length === 0 &&
      p.avoid_materials.length === 0 &&
      p.colour_mood === null)
  );
}

/** ARD 07: `settings.vastu` (default off). */
export const VastuSetting = z.enum(['off', 'on']);
export type VastuSetting = z.infer<typeof VastuSetting>;

/**
 * ARD 07: the optional Vastu guidance panel, only when `settings.vastu = 'on'`. `lines` may be empty
 * ("No common Vastu guidance for this room type"); `footer` is always `VASTU_GUIDANCE_LINE`. Never
 * part of an image instruction.
 */
export const WorkspaceVastu = z
  .object({
    lines: z.array(z.string().max(200)).max(6),
    footer: z.string().max(200),
  })
  .strict();
export type WorkspaceVastu = z.infer<typeof WorkspaceVastu>;

// ---- the generation spec ---------------------------------------------------------------------------

/**
 * `GenerationSpec` v1: the fifteen content fields of one generation, fully resolved (no field is
 * missing; Auto is an explicit value). Stored whole in `workspace_specs.spec`. The server makes the
 * `nonce`; `directions` stay empty until P06 fills them; `references` stay empty until P08.
 */
export const GenerationSpec = z
  .object({
    spec_version: z.literal(GENERATION_SPEC_VERSION),
    room_type: WorkspaceRoomType,
    style_id: id.nullable(),
    preservation: PreservationMode,
    prompt_text: PromptText,
    lighting: LightingChoice,
    colour_mood: ColourMood,
    furnishing: FurnishingLevel,
    plants: PlantsLevel,
    accessories: AccessoriesLevel,
    materials: MaterialsChoice,
    camera: CameraChoice,
    references: z.array(SpecReference).max(WORKSPACE_MAX_REFERENCES),
    concepts: Concepts,
    directions: z.array(ConceptDirection).max(WORKSPACE_MAX_CONCEPTS),
    seed: Seed,
    nonce: z.string().min(16).max(64),
    /**
     * Not a content field: the server records whether the words look like an attempt to steer the
     * model (`INJECTION_RE`); stored, never acted on.
     */
    flags: z.object({ injection_suspected: z.boolean() }).strict().optional(),
    /** ARD 06: the room reading the brief used (`workspace_settings.reading_run_id`), else null. */
    reading_run_id: id.nullable().optional(),
    /** ARD 06: `brief` when the design_spec step wrote the directions, `controls` when code did. */
    source: z.enum(['brief', 'controls']).optional(),
    /** ARD 06: the brief's one-line summary (empty for a controls spec). */
    explanation_summary: z.string().max(300).optional(),
    /** ARD 07: the chosen style's slug (null for Auto or a style without a spec). */
    style_slug: StyleRef.nullable().optional(),
    /** ARD 07: the project's preferences when the generation started (compiler v3 reads them). */
    preferences: SpecPreferences.optional(),
  })
  .strict();
export type GenerationSpec = z.infer<typeof GenerationSpec>;

/**
 * The settings draft the screens edit: the same controls without `nonce` and `directions`, every
 * field optional (absent means Auto, or the default for What stays, Concepts and Seed). Replaced
 * whole by `PATCH /workspace/projects/:id`.
 */
export const WorkspaceSettings = z
  .object({
    room_type: WorkspaceRoomType.optional(),
    style_id: id.nullable().optional(),
    prompt: PromptText.optional(),
    preservation: PreservationMode.optional(),
    lighting: z
      .object({ time_of_day: TimeOfDay.optional(), fixtures: LightFixtures.optional() })
      .strict()
      .optional(),
    colour_mood: ColourMood.optional(),
    furnishing: FurnishingLevel.optional(),
    plants: PlantsLevel.optional(),
    accessories: AccessoriesLevel.optional(),
    materials: z
      .object({
        floor: FloorMaterial.nullable().optional(),
        walls: WallFinish.nullable().optional(),
      })
      .strict()
      .optional(),
    camera: CameraChoice.optional(),
    references: z.array(SpecReference).max(WORKSPACE_MAX_REFERENCES).optional(),
    concepts: Concepts.optional(),
    seed: Seed.optional(),
    /**
     * ARD 07: what Tatva learned. Server-owned like the reading link: a PATCH without it keeps the
     * stored value; a PATCH with it replaces it (remove a chip, or Clear with empty lists).
     */
    preferences: WorkspacePreferences.optional(),
    /** ARD 07: show the optional Vastu guidance panel (default off). */
    vastu: VastuSetting.optional(),
  })
  .strict();
export type WorkspaceSettings = z.infer<typeof WorkspaceSettings>;

/** The settings with every default filled in (Auto, Strict, 3 concepts, no seed). */
export type ResolvedWorkspaceSettings = Omit<
  GenerationSpec,
  'spec_version' | 'nonce' | 'directions' | 'flags' | 'style_slug' | 'preferences'
>;

export const WORKSPACE_DEFAULT_CONCEPTS = 3;

/** Fills every absent control with its default (screen specs section 3: Auto first; Strict; 3). */
export function resolveWorkspaceSettings(s: WorkspaceSettings): ResolvedWorkspaceSettings {
  return {
    room_type: s.room_type ?? 'auto',
    style_id: s.style_id ?? null,
    preservation: s.preservation ?? 'strict',
    prompt_text: s.prompt ?? '',
    lighting: {
      time_of_day: s.lighting?.time_of_day ?? 'auto',
      fixtures: s.lighting?.fixtures ?? 'auto',
    },
    colour_mood: s.colour_mood ?? 'auto',
    furnishing: s.furnishing ?? 'auto',
    plants: s.plants ?? 'auto',
    accessories: s.accessories ?? 'auto',
    materials: { floor: s.materials?.floor ?? null, walls: s.materials?.walls ?? null },
    camera: s.camera ?? { mode: 'auto' },
    references: s.references ?? [],
    concepts: s.concepts ?? WORKSPACE_DEFAULT_CONCEPTS,
    seed: s.seed ?? null,
  };
}

// ---- runs ------------------------------------------------------------------------------------------

/**
 * The stage the clients show, mapped from the run status and `AiProgress.stage`.
 * `preparing_brief` is emitted only once P06 adds the brief step and `checking` once P06 or P12
 * add checks; 03C never emits them.
 */
export const WorkspaceRunStage = z.enum([
  'queued',
  'preparing_brief',
  'generating',
  'checking',
  'saving',
  'done',
  'partial',
  'failed',
  'cancelled',
]);
export type WorkspaceRunStage = z.infer<typeof WorkspaceRunStage>;

/**
 * Status and progress stage to the workspace stage. A run that ended without finishing every
 * concept but kept some (`failed` with outputs) is `partial`; the status says it is final.
 */
export function workspaceRunStage(
  status: AiRunStatus,
  stage: AiStage | undefined,
  conceptCount: number,
): WorkspaceRunStage {
  switch (status) {
    case 'queued':
      return 'queued';
    case 'running':
      if (stage === 'preparing_brief') return 'preparing_brief';
      if (stage === 'checking') return 'checking';
      return stage === 'validating' || stage === 'storing' || stage === 'saving'
        ? 'saving'
        : 'generating';
    case 'partial':
      return 'partial';
    case 'done':
      return 'done';
    case 'cancelled':
      return conceptCount > 0 ? 'partial' : 'cancelled';
    default:
      return conceptCount > 0 ? 'partial' : 'failed';
  }
}

/** Canonical amendment 14: one concept of a run. `output_id` is the "version id" keep takes. */
/** ARD 06: the four inline output checks of a stored concept (all true for a stored one). */
export const ConceptChecks = z
  .object({
    size: z.boolean(),
    aspect: z.boolean(),
    blank: z.boolean(),
    unchanged: z.boolean(),
    /** ARD 08: set on a concept that was too close to a reference picture (discarded, CHECK_FAILED). */
    copied_reference: z.boolean().optional(),
  })
  .strict();
export type ConceptChecks = z.infer<typeof ConceptChecks>;

export const WorkspaceConcept = z
  .object({
    output_id: id,
    file_id: id.nullable(),
    concept_label: z.string().max(64).nullable(),
    kept: z.boolean(),
    /** ARD 06: the version made for this concept on success (null for runs before 06). */
    version_id: id.nullable(),
    /**
     * ARD 06: "Why this design" lines and palette chips from the spec direction (empty before 06).
     * ARD 07: grounded lines with cites (a cite `direction.palette[i]` shows `palette[i]` as a dot).
     */
    why: z.array(ExplanationLine).max(4),
    /** ARD 07: the concept's style slug (null for Auto controls directions and older runs). */
    style_slug: z.string().max(80).nullable(),
    palette: z.array(Hex).max(6),
    /** ARD 06: what stayed (from the spec); `conceptual` shows the "Conceptual" chip. */
    preservation: PreservationMode.nullable(),
    checks: ConceptChecks.nullable(),
    /**
     * ARD 13 (D-ARD-20): the image check of this concept. `checking` while moderation or staff
     * review has not approved it (the owner sees it; share, send and export are refused); `held`
     * when moderation or staff held it (`file_id` is then null and its use was returned). Absent
     * once approved.
     */
    review: z.enum(['checking', 'held']).optional(),
  })
  .strict();
export type WorkspaceConcept = z.infer<typeof WorkspaceConcept>;

/** Canonical amendment 14: one generation run of the project. */
export const WorkspaceRun = z
  .object({
    run_id: id,
    status: AiRunStatus,
    stage: WorkspaceRunStage,
    /** The concept being made and how many were asked (from the run progress), else null. */
    concept: z.number().int().min(1).nullable(),
    of: z.number().int().min(1).nullable(),
    error_code: AiRunErrorCode.nullable(),
    /** D-ARD-12: the run ended with nothing made and its use was given back (never assumed). */
    use_returned: z.boolean(),
    concepts: z.array(WorkspaceConcept),
    spec_id: id.nullable(),
    /** The seed asked for, and whether the image service applies seeds (null: no seed asked). */
    seed: z.number().int().min(0).nullable(),
    seed_applied: z.boolean().nullable(),
    /**
     * ARD 06: `brief` when the design brief step wrote the directions, `controls` when they were
     * made in code ("Brief made from your choices"), null before the spec exists.
     */
    brief_source: z.enum(['brief', 'controls']).nullable(),
    /** ARD 06: part of the description was not used (it looked like an instruction to the AI). */
    description_dropped: z.boolean(),
    /**
     * ARD 08: reference pictures this run used as words only (the image service takes fewer
     * pictures, or none), so the generate bar can say "1 reference was used as words only".
     */
    references_as_words: z.number().int().min(0).max(WORKSPACE_MAX_REFERENCES),
    created_at: isoInstant,
  })
  .strict();
export type WorkspaceRun = z.infer<typeof WorkspaceRun>;

// ---- placeholders for later prompts (types only, no routes in 03C) ---------------------------------

export const WorkspaceReferenceStatus = z.enum([
  'pending',
  'analysing',
  'ready',
  'refused',
  'failed',
]);
export type WorkspaceReferenceStatus = z.infer<typeof WorkspaceReferenceStatus>;

/**
 * ARD 08: one member reference picture of the project (`workspace_references`). `status` is the
 * row's `analysis_status`; `analysis` is the reading once `ready` (a `refused` row keeps the reading
 * that carries the refusal reason).
 */
export const WorkspaceReference = z
  .object({
    id,
    file_id: id,
    role: ReferenceRole,
    status: WorkspaceReferenceStatus,
    analysis: ReferenceAnalysis.nullable(),
    created_at: isoInstant,
  })
  .strict();
export type WorkspaceReference = z.infer<typeof WorkspaceReference>;

/** ARD 09: what a region edit changes (prompt 09 H.8 guidance per kind). */
export const EditKind = z.enum(['material', 'colour', 'replace', 'remove', 'add', 'lighting']);
export type EditKind = z.infer<typeof EditKind>;
/** ARD 09: `local` keeps everything outside the mask (composited back); `whole` changes the picture. */
export const EditScope = z.enum(['local', 'whole']);
export type EditScope = z.infer<typeof EditScope>;

const Point = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]);
const MaskMode = z.enum(['paint', 'erase']);

/**
 * Canonical amendment 17, ARD 09: the five selection kinds, in normalised image coordinates (0 to 1
 * of the base display's width and height). `brush` strokes (paint or erase, width a share of the
 * short edge, 0.002 to 0.2), `box`, `lasso` (a closed polygon) and `segment` (a mask of a done
 * `room_segment` run, by label); `composite` combines them in paint order. The geometry helpers
 * (`selectionToSvg`, `validateSelection`) are in `workspace-mask.ts`.
 */
export const MaskPart = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('brush'),
      strokes: z
        .array(
          z
            .object({
              mode: MaskMode,
              width: z.number().min(0.002).max(0.2),
              points: z.array(Point).min(2).max(2000),
            })
            .strict(),
        )
        .max(200),
    })
    .strict(),
  z
    .object({
      kind: z.literal('box'),
      x: z.number().min(0).max(1),
      y: z.number().min(0).max(1),
      w: z.number().min(0).max(1),
      h: z.number().min(0).max(1),
      mode: MaskMode,
    })
    .strict(),
  z
    .object({ kind: z.literal('lasso'), points: z.array(Point).min(3).max(500), mode: MaskMode })
    .strict(),
  z
    .object({
      kind: z.literal('segment'),
      segment_run_id: id,
      label: z.string().max(60).nullable(),
    })
    .strict(),
]);
export const MaskSelection = z.union([
  MaskPart,
  z.object({ kind: z.literal('composite'), parts: z.array(MaskPart).min(1).max(20) }).strict(),
]);
export type MaskSelection = z.infer<typeof MaskSelection>;
export type MaskPart = z.infer<typeof MaskPart>;

/**
 * ARD 09: `POST /workspace/projects/:id/edits`. At most one of `selection` (vectors, the server
 * builds the mask) or `mask_file_id` (an uploaded canonical `ai_mask` PNG). Neither is allowed for
 * `lighting` (whole picture) and, in the API, when the instruction names a label of the current
 * segment run (scope rules, prompt 09 H.4); otherwise the API answers `selection_required`.
 */
export const EditRegionRequest = z
  .object({
    base_version_id: id,
    kind: EditKind,
    instruction: z.string().trim().min(1).max(WORKSPACE_PROMPT_MAX),
    selection: MaskSelection.optional(),
    mask_file_id: id.optional(),
    reference_ids: z.array(id).max(1).optional(),
    nonce: z.string().min(16).max(64),
  })
  .strict()
  .refine((b) => !(b.selection !== undefined && b.mask_file_id !== undefined), {
    message: 'one_mask_source',
    path: ['mask_file_id'],
  });
export type EditRegionRequest = z.infer<typeof EditRegionRequest>;

/** ARD 09: the stage of a region edit (`ai_run_events` steps, mapped from the run). */
export const EditStage = z.enum([
  'queued',
  'preparing_mask',
  'calling_provider',
  'compositing',
  'checking',
  'saving',
  'done',
  'failed',
  'cancelled',
]);
export type EditStage = z.infer<typeof EditStage>;

export const EDIT_STATUSES = [
  'queued',
  'running',
  'done',
  'failed',
  'refused',
  'cancelled',
] as const;

/** ARD 09: the edit's run status and progress stage as the screens show it. */
export function editStage(status: AiRunStatus | null, stage: AiStage | undefined): EditStage {
  switch (status) {
    case null:
    case 'queued':
      return 'queued';
    case 'running':
    case 'partial':
      return stage === 'preparing_mask' ||
        stage === 'calling_provider' ||
        stage === 'compositing' ||
        stage === 'checking' ||
        stage === 'saving'
        ? stage
        : stage === 'storing'
          ? 'saving'
          : 'preparing_mask';
    case 'done':
      return 'done';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'failed';
  }
}

/** ARD 09 (prompt 09 H.3): what the provider changed outside the mask, and what Tatva kept. */
export const OutsideMaskChecks = z
  .object({
    /** Mean absolute RGB difference between the resized output and the base where the mask is 0. */
    provider_mad: z.number().min(0).max(255),
    /** Share of outside pixels the provider changed at all. */
    provider_changed_ratio: z.number().min(0).max(1),
    /** Outside pixels that differ after compositing: always 0 (non-zero fails the run). */
    final_changed_pixels: z.number().int().min(0),
    mask_coverage: z.number().min(0).max(1),
    feather_px: z.number().min(0),
    adapter_mask_mode: z.enum(['exact', 'guidance', 'none']),
  })
  .strict();
export type OutsideMaskChecks = z.infer<typeof OutsideMaskChecks>;

/** ARD 09: `ai_run_outputs.checks` of an edit output. `outside_mask` is null for a whole edit. */
export const EditChecks = z
  .object({
    scope: EditScope,
    outside_mask: OutsideMaskChecks.nullable(),
    /** False when the current version had moved, so the edit did not become current. */
    current_moved: z.boolean(),
  })
  .strict();
export type EditChecks = z.infer<typeof EditChecks>;

/** ARD 09: one region edit of the project (`workspace_edits`, last 20 in the payload). */
export const WorkspaceEdit = z
  .object({
    id,
    base_version_id: id,
    kind: EditKind,
    scope: EditScope,
    instruction: z.string().max(WORKSPACE_PROMPT_MAX),
    status: z.enum(EDIT_STATUSES),
    stage: EditStage,
    run_id: id.nullable(),
    result_version_id: id.nullable(),
    failure_code: z.string().max(64).nullable(),
    /** D-ARD-12: the edit made nothing and its use was given back ("Nothing was used up"). */
    use_returned: z.boolean(),
    /** The edit finished but the current version had moved: "Your edit is ready" with "Show it". */
    current_moved: z.boolean(),
    created_at: isoInstant,
  })
  .strict();
export type WorkspaceEdit = z.infer<typeof WorkspaceEdit>;

/** ARD 09: the run-length hit grid of a segment mask (`workspace-mask.ts` reads it). */
export const SegmentHitGrid = z
  .object({
    cols: z.number().int().min(1).max(256),
    rows: z.number().int().min(1).max(1024),
    runs: z.array(z.number().int().min(0)).max(96 * 1024),
  })
  .strict();

const Unit = z.number().min(0).max(1);
export const MaskBoundsSchema = z.object({ x0: Unit, y0: Unit, x1: Unit, y1: Unit }).strict();

/** ARD 09: one tap-to-select object of the current version (`room_segment` output). */
export const WorkspaceSegment = z
  .object({
    label: z.string().max(60),
    file_id: id,
    score: z.number().min(0).max(1),
    bounds: MaskBoundsSchema,
    hit_grid: SegmentHitGrid,
  })
  .strict();
export type WorkspaceSegment = z.infer<typeof WorkspaceSegment>;

/**
 * ARD 09: tap-to-select for the current version. `off` (flag off: not rendered), `not_set_up` (no
 * segmentation service: "Tap-to-select is not set up. Draw over the part instead."), `none` (none
 * asked yet), `loading`, `ready`, `failed`.
 */
export const WorkspaceSegments = z
  .object({
    state: z.enum(['off', 'not_set_up', 'none', 'loading', 'ready', 'failed']),
    run_id: id.nullable(),
    version_id: id.nullable(),
    items: z.array(WorkspaceSegment).max(32),
  })
  .strict();
export type WorkspaceSegments = z.infer<typeof WorkspaceSegments>;

/** ARD 09: `POST /workspace/projects/:id/segments`. Labels default to the room reading's. */
export const StartSegmentsRequest = z
  .object({
    version_id: id,
    labels: z.array(z.string().trim().min(1).max(40)).min(1).max(32).optional(),
  })
  .strict();
export type StartSegmentsRequest = z.infer<typeof StartSegmentsRequest>;

/** ARD 09: the 202 answer of `POST .../edits`. */
export const StartEditResponse = z.object({ edit_id: id, run_id: id }).strict();
export type StartEditResponse = z.infer<typeof StartEditResponse>;
/** ARD 09: the 202 answer of `POST .../segments`. */
export const StartSegmentsResponse = z.object({ run_id: id }).strict();
export type StartSegmentsResponse = z.infer<typeof StartSegmentsResponse>;

// ---- ARD 10: conversational editing ------------------------------------------------------------

/** ARD 10: the member's message length (`CreateTurnRequest.text`). */
export const TURN_TEXT_MAX = 1000;
/** ARD 10: `ai.workspace.chat_context_turns` default (seed 067): turns sent back to the model. */
export const CHAT_CONTEXT_TURNS = 8;
/** ARD 10 (H.2): code tool calls a turn may make, and image actions (generation or edit) a turn. */
export const TURN_MAX_TOOL_CALLS = 3;
export const TURN_MAX_IMAGE_ACTIONS = 1;
/** ARD 10: `GET /workspace/projects/:id/turns` page size cap. */
export const TURN_PAGE_MAX = 50;

const NoMarkup = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !/[<>]/.test(s), { message: 'no_markup' });

/** ARD 10: the part an edit intent names: an object label, or the member's own selection. */
export const TurnTarget = z.union([
  z.object({ label: NoMarkup(60) }).strict(),
  z.object({ region: z.literal('selection') }).strict(),
]);
export type TurnTarget = z.infer<typeof TurnTarget>;

/**
 * ARD 10 (H.2, H.3): the controls a chat turn may change. Server-owned or member-only keys (the
 * learned preferences, the references, the seed and the style, which goes through `generate`) are
 * not in it, so a model can never set them.
 */
export const TurnControlsPatch = WorkspaceSettings.omit({
  preferences: true,
  references: true,
  seed: true,
  style_id: true,
  prompt: true,
}).strict();
export type TurnControlsPatch = z.infer<typeof TurnControlsPatch>;

/**
 * ARD 10: what Claude plans for one member message, discriminated on `kind`. `generate` is a whole
 * room restyle (the generation flow); `edit` changes one part (the edit flow; a whole-picture
 * Lighting change too, scope `whole`); `set_controls` saves a draft and runs nothing; `explain`
 * answers from the stored spec and version facts; `ask` asks the member (options become buttons).
 * `style_id` is a style slug or id; code resolves it.
 */
export const TurnIntent = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('generate'),
      direction: NoMarkup(300),
      style_id: z.string().trim().min(1).max(60).optional(),
      preservation: PreservationMode.optional(),
      concepts: z.number().int().min(1).max(WORKSPACE_MAX_CONCEPTS).optional(),
      use_reference_ids: z.array(id).max(WORKSPACE_MAX_REFERENCES).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('edit'),
      target: TurnTarget,
      change: NoMarkup(300),
      edit_kind: EditKind,
    })
    .strict(),
  z.object({ kind: z.literal('set_controls'), patch: TurnControlsPatch }).strict(),
  z
    .object({
      kind: z.literal('explain'),
      topic: z.enum(['design', 'version', 'changes', 'limits']),
      version_id: id.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('ask'),
      question: NoMarkup(200),
      options: z.array(NoMarkup(40)).max(4).optional(),
    })
    .strict(),
]);
export type TurnIntent = z.infer<typeof TurnIntent>;
export type TurnIntentKind = TurnIntent['kind'];

/** ARD 10: what the model returns for one turn (`ai_prompts ('design_turn','t1').schema`). */
export const TurnStep = z
  .object({
    reply: NoMarkup(600),
    intent: TurnIntent,
    planned_changes: z.array(NoMarkup(120)).max(5),
    keep: z.array(NoMarkup(60)).max(8),
  })
  .strict();
export type TurnStep = z.infer<typeof TurnStep>;
/** The JSON schema stored with the `design_turn` prompt (seed 067; tests keep them equal). */
export const TURN_STEP_JSON_SCHEMA = z.toJSONSchema(TurnStep);

/** ARD 10: the code tools a turn may run (H.2). The model never names a tool. */
export const TurnTool = z.enum([
  'apply_settings_patch',
  'queue_generation',
  'queue_edit',
  'request_segments',
  'explain_from_spec',
  'ask_user',
]);
export type TurnTool = z.infer<typeof TurnTool>;

/** ARD 10: what a turn started, and what it led to (the version an edit made). */
export const TurnAction = z
  .object({
    kind: z.enum(['generation', 'edit', 'settings', 'segments', 'none']),
    run_id: id.optional(),
    edit_id: id.optional(),
    version_id: id.optional(),
    /** Set when the action failed or was refused: the run's error code, or the refusal. */
    failure_code: z.string().max(64).optional(),
    /** D-ARD-12: the image step made nothing and its use was given back ("Nothing was used up"). */
    use_returned: z.boolean().optional(),
  })
  .strict();
export type TurnAction = z.infer<typeof TurnAction>;

// ---- AI3-06: project-aware chat with engine tools ------------------------------------------------

/** AI3-06: engine tool calls one chat turn may make (all rounds together). */
export const PROJECT_CHAT_MAX_TOOL_CALLS = 4;
/** AI3-06: model calls one tool turn may make before it must answer (the first plus tool rounds). */
export const PROJECT_CHAT_MAX_MODEL_CALLS = 5;
/** AI3-06: figures one reply may show. */
export const PROJECT_CHAT_MAX_FIGURES = 12;
/** AI3-06: remembered lines one project keeps, and the lines the chat reads. */
export const PROJECT_MEMORY_MAX = 30;
export const PROJECT_MEMORY_CONTEXT = 12;
export const PROJECT_MEMORY_TEXT_MAX = 300;

/** AI3-06: the closed list of engine tools a chat step may name. Code runs them; none changes data. */
export const ChatToolName = z.enum([
  'size_pieces',
  'check_clearances',
  'compute_quantities',
  'lookup_knowledge',
  'get_project_memory',
]);
export type ChatToolName = z.infer<typeof ChatToolName>;

/** AI3-06: one engine tool call named by the model, with its arguments. */
export const ChatToolCall = z.discriminatedUnion('tool', [
  z
    .object({
      tool: z.literal('size_pieces'),
      wall: z.enum(['north', 'east', 'south', 'west']),
      people: z.number().int().min(1).max(6).optional(),
      storage: z.boolean().optional(),
    })
    .strict(),
  z.object({ tool: z.literal('check_clearances') }).strict(),
  z.object({ tool: z.literal('compute_quantities') }).strict(),
  z.object({ tool: z.literal('lookup_knowledge'), query: NoMarkup(120) }).strict(),
  z.object({ tool: z.literal('get_project_memory') }).strict(),
]);
export type ChatToolCall = z.infer<typeof ChatToolCall>;

/**
 * AI3-06: what the model returns for one step of a tool turn (`ai_prompts ('design_turn','t3')`).
 * The `TurnStep` fields plus `tool_calls`: a non-empty list asks code to run those tools and send
 * the results back; an empty list is the answer. A figure in `reply` is written only as a citation
 * `{r1.n2}` (tool result r1, its number n2); code writes the value and unit, and a sentence with any
 * other number is removed.
 */
export const ProjectChatStep = z
  .object({
    reply: NoMarkup(600),
    intent: TurnIntent,
    planned_changes: z.array(NoMarkup(120)).max(5),
    keep: z.array(NoMarkup(60)).max(8),
    tool_calls: z.array(ChatToolCall).max(PROJECT_CHAT_MAX_TOOL_CALLS),
  })
  .strict();
export type ProjectChatStep = z.infer<typeof ProjectChatStep>;
/** The JSON schema stored with the `design_turn t3` prompt (seed 104; tests keep them equal). */
export const PROJECT_CHAT_STEP_JSON_SCHEMA = z.toJSONSchema(ProjectChatStep);

/** AI3-06: whether a figure rests on sizes confirmed on site (measured) or not (estimate). */
export const FigureBasis = z.enum(['estimate', 'measured']);
export type FigureBasis = z.infer<typeof FigureBasis>;

/** AI3-06: one number in a reply, computed by an engine tool (never typed by the model). */
export const ChatFigure = z
  .object({
    /** The citation it replaced, such as `r1.n2`. */
    ref: z.string().regex(/^r[1-9]\.n[0-9]{1,2}$/),
    tool: ChatToolName,
    value: z.number(),
    unit: z.enum(['mm', 'm', 'm2', 'nos', 'pct']),
    label: z.string().max(80),
    basis: FigureBasis,
  })
  .strict();
export type ChatFigure = z.infer<typeof ChatFigure>;

/** AI3-06: one line in "What Tatva remembers". */
export const ProjectMemoryKind = z.enum(['requirement', 'decision', 'rejected']);
export type ProjectMemoryKind = z.infer<typeof ProjectMemoryKind>;
export const ProjectMemoryItem = z
  .object({
    id,
    kind: ProjectMemoryKind,
    text: z.string().max(PROJECT_MEMORY_TEXT_MAX),
    source_turn_id: id.nullable(),
    approved_by_member: z.boolean(),
    created_at: isoInstant,
  })
  .strict();
export type ProjectMemoryItem = z.infer<typeof ProjectMemoryItem>;
/** AI3-06: `GET /workspace/projects/:id/memory`, newest first. */
export const ProjectMemoryList = z.object({ items: z.array(ProjectMemoryItem) }).strict();
export type ProjectMemoryList = z.infer<typeof ProjectMemoryList>;
/** AI3-06: `POST /workspace/projects/:id/memory`: the member adds a line themselves. */
export const CreateProjectMemoryRequest = z
  .object({
    kind: ProjectMemoryKind.default('requirement'),
    text: NoMarkup(PROJECT_MEMORY_TEXT_MAX),
  })
  .strict();
export type CreateProjectMemoryRequest = z.input<typeof CreateProjectMemoryRequest>;

export const TURN_STATUSES = ['planned', 'queued', 'done', 'failed', 'blocked'] as const;

/** Read from `workspace_turns` (ARD 10). Member turns carry only `text`. */
export const WorkspaceTurn = z
  .object({
    id,
    role: z.enum(['member', 'assistant']),
    text: z.string().max(2000),
    intent: TurnIntent.nullable(),
    planned_changes: z.array(z.string().max(120)).nullable(),
    /** What the reply says stays as it is (`TurnStep.keep`). */
    keep: z.array(z.string().max(60)).max(8).optional(),
    action: TurnAction.nullable().optional(),
    status: z.enum(TURN_STATUSES),
    /** The planning run (`design_turn`) of an assistant turn. */
    run_id: id.nullable(),
    /** AI3-06: the engine figures in the reply, each tagged estimate or measured (absent: none). */
    figures: z.array(ChatFigure).max(PROJECT_CHAT_MAX_FIGURES).optional(),
    created_at: isoInstant,
  })
  .strict();
export type WorkspaceTurn = z.infer<typeof WorkspaceTurn>;

/**
 * ARD 10: `POST /workspace/projects/:id/turns`. `version_id` is the version on screen (null on a
 * photo-only project); `selection` is the member's drawn area when "Use my selection" is ticked.
 */
export const CreateTurnRequest = z
  .object({
    text: z.string().trim().min(1).max(TURN_TEXT_MAX),
    selection: MaskSelection.optional(),
    version_id: id.nullable(),
    nonce: z.string().min(16).max(64),
  })
  .strict();
export type CreateTurnRequest = z.infer<typeof CreateTurnRequest>;

/** ARD 10: the 200 answer of `POST .../turns`. */
export const CreateTurnResponse = z
  .object({ member_turn: WorkspaceTurn, assistant_turn: WorkspaceTurn })
  .strict();
export type CreateTurnResponse = z.infer<typeof CreateTurnResponse>;

/** ARD 10: `GET /workspace/projects/:id/turns?before=&limit=` (newest first). */
export const WorkspaceTurnListQuery = z
  .object({
    before: z.string().max(512).optional(),
    limit: z.coerce.number().int().min(1).max(TURN_PAGE_MAX).optional(),
  })
  .strict();
export type WorkspaceTurnListQuery = z.infer<typeof WorkspaceTurnListQuery>;
export const WorkspaceTurnList = z
  .object({ items: z.array(WorkspaceTurn), next: z.string().nullable() })
  .strict();
export type WorkspaceTurnList = z.infer<typeof WorkspaceTurnList>;

/**
 * ARD 10: the suggestion chips of an empty chat, from the room reading: up to three "Change the
 * <thing>" chips (furniture first, then floor and walls), then the fixed warmer light chip. The
 * clients render `ws.chat.chip.change` with the label and `ws.chat.chip.warmer_light`.
 */
export function chatSuggestions(
  reading: RoomReadingV3 | null | undefined,
): { kind: 'change' | 'warmer_light'; label?: string }[] {
  const labels: string[] = [];
  for (const f of reading?.furniture ?? []) {
    const l = f.category.replace(/-/g, ' ');
    if (!labels.includes(l)) labels.push(l);
  }
  if (reading) labels.push('floor', 'walls');
  return [
    ...[...new Set(labels)].slice(0, 3).map((label) => ({ kind: 'change' as const, label })),
    { kind: 'warmer_light' as const },
  ];
}

// ---- approximate room (ARD 11) --------------------------------------------------------------------

/**
 * ARD 11: the input sanity bounds for "Make an approximate room". They only stop typing slips (a
 * missing digit, metres typed as millimetres); they are not claims about Indian rooms.
 */
export const APPROXIMATE_ROOM_BOUNDS = {
  width_mm: { min: 1_000, max: 20_000 },
  depth_mm: { min: 1_000, max: 20_000 },
  ceiling_height_mm: { min: 2_100, max: 6_000 },
} as const;

const boundedMm = (b: { min: number; max: number }) => z.number().int().min(b.min).max(b.max);

/** The unit the member typed in; sizes always travel as integer millimetres. */
export const EnteredUnit = z.enum(['mm', 'cm', 'm', 'ft_in']);
export type EnteredUnit = z.infer<typeof EnteredUnit>;

/** A reading item reference: `window-0`, `door-1`, `furniture-2` (index in the reading as shown). */
export const AnalysisRef = z.string().regex(/^(window|door|furniture)-\d{1,2}$/);
export type AnalysisRef = z.infer<typeof AnalysisRef>;

/** The walls of the room designer plan (same values as `WallSide` in `design.ts`). */
const PlanWall = z.enum(['north', 'east', 'south', 'west']);

/**
 * ARD 11: `POST /workspace/projects/:id/scene`. Sizes are only what the member typed (never read
 * from the photo, the reading text, depth or masks). `camera_wall` is the wall the photo looks at.
 */
export const ApproximateSceneRequest = z
  .object({
    /** The version the reading is of; null for the project's own photo before any version exists. */
    source_version_id: id.nullable(),
    room_type: RoomType,
    name: z.string().trim().min(1).max(80),
    dimensions: z
      .object({
        width_mm: boundedMm(APPROXIMATE_ROOM_BOUNDS.width_mm),
        depth_mm: boundedMm(APPROXIMATE_ROOM_BOUNDS.depth_mm),
        ceiling_height_mm: boundedMm(APPROXIMATE_ROOM_BOUNDS.ceiling_height_mm),
      })
      .strict(),
    entered_unit: EnteredUnit,
    camera_wall: PlanWall,
    openings: z
      .array(
        z
          .object({
            analysis_ref: AnalysisRef,
            wall: z.union([PlanWall, z.literal('not_in_room')]),
            include: z.boolean(),
          })
          .strict(),
      )
      .max(12),
    furniture: z
      .array(z.object({ analysis_ref: AnalysisRef, include: z.boolean() }).strict())
      .max(30),
    on_site_confirmed: z.boolean().default(false),
    /**
     * T2-7b: the AI concept (a workspace output) whose furniture goes into the room. Optional and
     * sent only by newer phones; a body without it is read exactly as before.
     */
    source_output_id: id.optional(),
  })
  .strict();
export type ApproximateSceneRequest = z.infer<typeof ApproximateSceneRequest>;
export type ApproximateSceneRequestInput = z.input<typeof ApproximateSceneRequest>;

/** 422 `VALIDATION_FAILED` reasons of the scene route (`details.reason`). */
export const ApproximateSceneFailure = z.enum([
  'analysis_required',
  'dimensions_required',
  'dimensions_out_of_range',
  'wall_assignment_invalid',
  'could_not_build',
]);
export type ApproximateSceneFailure = z.infer<typeof ApproximateSceneFailure>;

/** 201 of the scene route. `placed` and `not_placed` hold reading refs (`furniture-0`). */
export const ApproximateSceneResult = z
  .object({
    design_project_id: id,
    readiness: z.enum(['concept_only', 'needs_site_verification', 'ready_for_review']),
    placed: z.array(AnalysisRef).max(30),
    not_placed: z.array(AnalysisRef).max(30),
    labels: z.object({ approximate: z.literal(true) }).strict(),
  })
  .strict();
export type ApproximateSceneResult = z.infer<typeof ApproximateSceneResult>;

/** A room designer project made from this workspace project (newest first in the payload). */
export const WorkspaceSceneProject = z
  .object({
    id,
    title: z.string().min(1).max(80),
    created_at: isoInstant,
    readiness: z.enum(['concept_only', 'needs_site_verification', 'ready_for_review']).nullable(),
  })
  .strict();
export type WorkspaceSceneProject = z.infer<typeof WorkspaceSceneProject>;

/** Reading refs in the order both clients list them: windows, then doors, then furniture. */
export function readingRefs(v3: {
  windows: readonly unknown[];
  doors: readonly unknown[];
  furniture: readonly unknown[];
}): { windows: AnalysisRef[]; doors: AnalysisRef[]; furniture: AnalysisRef[] } {
  return {
    windows: v3.windows.slice(0, 8).map((_, i) => `window-${i}`),
    doors: v3.doors.slice(0, 6).map((_, i) => `door-${i}`),
    furniture: v3.furniture.slice(0, 16).map((_, i) => `furniture-${i}`),
  };
}

/** Typed sizes to integer millimetres (rounded to the nearest millimetre; the UI shows the result). */
export function toMillimetres(unit: EnteredUnit, value: number, inches = 0): number {
  switch (unit) {
    case 'mm':
      return Math.round(value);
    case 'cm':
      return Math.round(value * 10);
    case 'm':
      return Math.round(value * 1000);
    case 'ft_in':
      // 1 inch = 25.4 mm exactly (international inch).
      return Math.round((value * 12 + inches) * 25.4);
  }
}

// ---- room reading (ARD 05) -------------------------------------------------------------------------

/**
 * ARD 05: the project's room reading. The link is `design_projects.workspace_settings.reading_run_id`
 * (server-owned, never in `settings`); the reading itself is the `room_analysis` run and its
 * `room_findings` row. `v3` is the model's reading (never changed by edits); `edits` are the
 * person's corrections; `summary` is `summariseRoomReading(v3, edits)` (words only, no numbers).
 */
export const WorkspaceReading = z
  .object({
    run_id: id,
    status: AiRunStatus,
    /** 3 for a `p3` reading, else 2 (a p1 or p2 reading has no `v3`). */
    version: z.union([z.literal(2), z.literal(3)]),
    prompt_version: z.string().max(40),
    v3: RoomReadingV3.nullable(),
    findings: RoomFindingDetails.nullable(),
    edits: RoomReadingV3Edits,
    summary: z.array(z.string().max(200)).max(4),
    provenance: RoomProvenance.nullable(),
    /** The photo refusal the reading found (person, document, not a room), else null. */
    refusal: z.enum(['person', 'document', 'not_a_room']).nullable(),
    error_code: AiRunErrorCode.nullable(),
    /** D-ARD-12: the run ended with nothing made and its use was given back. */
    use_returned: z.boolean(),
    /** The retry rule (failed, unclear photo, blocked, or older than the active prompt) allows "Read again". */
    can_retry: z.boolean(),
  })
  .strict();
export type WorkspaceReading = z.infer<typeof WorkspaceReading>;

/** `POST /workspace/projects/{id}/reading`: start, or read again with a new nonce. */
export const StartWorkspaceReading = z
  .object({
    accept_warnings: z.boolean().optional(),
    nonce: z
      .string()
      .regex(/^[A-Za-z0-9_-]{8,64}$/)
      .optional(),
  })
  .strict();
export type StartWorkspaceReading = z.infer<typeof StartWorkspaceReading>;

/** What the reading area shows (prompt 05 section G); `not_set_up` and `offline` are client states. */
export type WorkspaceReadingState =
  'not_started' | 'reading' | 'done' | 'partly_read' | 'failed' | 'refused';

export function workspaceReadingState(r: WorkspaceReading | null): WorkspaceReadingState {
  if (!r) return 'not_started';
  if (r.status === 'queued' || r.status === 'running' || r.status === 'partial') return 'reading';
  if (r.refusal) return 'refused';
  if (r.status === 'done') return r.v3 && readingPartlyRead(r.v3) ? 'partly_read' : 'done';
  return 'failed';
}

/** The confidence word copy keys both clients use (`ws.reading.confidence.*`). */
export const READING_CONFIDENCE_KEYS: Record<FindingConfidence, string> = {
  high: 'ws.reading.confidence.high',
  medium: 'ws.reading.confidence.medium',
  low: 'ws.reading.confidence.low',
};

// ---- projects --------------------------------------------------------------------------------------

export const WorkspaceProjectSummary = z
  .object({
    id,
    title: z.string().min(1).max(80),
    room_type: WorkspaceRoomType,
    thumbnail_file_id: id.nullable(),
    current_version_id: id.nullable(),
    updated_at: isoInstant,
    last_opened_at: isoInstant.nullable(),
    active_run: z.boolean(),
  })
  .strict();
export type WorkspaceProjectSummary = z.infer<typeof WorkspaceProjectSummary>;

export const WorkspaceProjectList = z
  .object({ items: z.array(WorkspaceProjectSummary), next: z.string().nullable() })
  .strict();
export type WorkspaceProjectList = z.infer<typeof WorkspaceProjectList>;

export const WorkspaceProjectListQuery = z
  .object({ before: z.string().max(512).optional() })
  .strict();
export type WorkspaceProjectListQuery = z.infer<typeof WorkspaceProjectListQuery>;

/** D-ARD-12: uses left for `room_redesign`. Fields are omitted when `ai.limits` has no row. */
export const WorkspaceUses = z
  .object({
    remaining: z.number().int().min(0).optional(),
    limit: z.number().int().min(0).optional(),
    reset_at: isoInstant.optional(),
    period_days: z.number().int().min(1).optional(),
  })
  .strict();
export type WorkspaceUses = z.infer<typeof WorkspaceUses>;

/** The stored limits the screens count against (`ai.workspace`, seed 053). */
export const WorkspaceLimits = z
  .object({
    max_concepts: z.number().int().min(1).max(WORKSPACE_MAX_CONCEPTS),
    prompt_max_chars: z.number().int().min(1),
    max_references: z.number().int().min(0),
    /** ARD 09: `ai.workspace.edit_feather_px` (the feather preview uses the same value). */
    edit_feather_px: z.number().int().min(0).max(64),
  })
  .strict();
export type WorkspaceLimits = z.infer<typeof WorkspaceLimits>;

/** `GET /workspace/projects/:id`: the one payload web and phone render from. */
export const WorkspaceProject = WorkspaceProjectSummary.extend({
  settings: WorkspaceSettings,
  source_photo_set_id: id.nullable(),
  source_file_id: id.nullable(),
  versions: z.array(RedesignVersion),
  runs: z.array(WorkspaceRun),
  references: z.array(WorkspaceReference),
  turns: z.array(WorkspaceTurn),
  uses: WorkspaceUses,
  limits: WorkspaceLimits,
  /** Whether the image service on the route applies a seed (the Seed row shows only when true). */
  seed_supported: z.boolean(),
  /** ARD 05: the room reading linked to the project, or null before the first one starts. */
  reading: WorkspaceReading.nullable(),
  /** ARD 06 (21b): whether "Improve" can run here (the `design_spec` step is on and set up). */
  prompt_assist: z.boolean(),
  /** ARD 07: the Vastu guidance panel; null unless `settings.vastu = 'on'`. */
  vastu: WorkspaceVastu.nullable(),
  /**
   * ARD 08: the Inspiration section. `off` (flag `ai_workspace_references` off: not rendered),
   * `not_set_up` (pictures cannot be read here: "Reading inspiration photos is not set up yet", add
   * disabled; a picture is never used unread), `on`.
   */
  references_state: z.enum(['on', 'not_set_up', 'off']),
  /**
   * ARD 09: "Change a part". `off` (flag `ai_workspace_edits` off: no entry), `not_set_up` (no edit
   * service: the edit bar says so), `on`.
   */
  edits_state: z.enum(['on', 'not_set_up', 'off']),
  /** ARD 09: the last 20 region edits, newest first. */
  edits: z.array(WorkspaceEdit).max(20),
  /** ARD 09: uses left in the `room_edit` bucket ("Uses 1 of N left until <date>"). */
  edit_uses: WorkspaceUses,
  /** ARD 09: tap-to-select objects of the current version. */
  segments: WorkspaceSegments,
  /**
   * ARD 10: the Chat tab. `off` (flag `ai_workspace_chat` off: no tab), `not_set_up` (the planning
   * step is off or has no service: input disabled with honest copy), `on`. Absent reads as `off`.
   */
  chat_state: z.enum(['on', 'not_set_up', 'off']).optional(),
  /**
   * ARD 11: "Make an approximate room". `on` when flag `ai_workspace_scene` (and the room designer)
   * is on, else `off` (no entry). Absent reads as `off`.
   */
  scene_state: z.enum(['on', 'off']).optional(),
  /** ARD 11: room designer projects made from this project, newest first (empty while off). */
  scene_projects: z.array(WorkspaceSceneProject).max(20).optional(),
}).strict();
export type WorkspaceProject = z.infer<typeof WorkspaceProject>;

/** `POST /workspace/projects`: exactly one source. */
export const CreateWorkspaceProject = z
  .object({
    source_photo_set_id: id.optional(),
    source_file_id: id.optional(),
    from_redesign_run_id: id.optional(),
    title: z.string().trim().min(1).max(80).optional(),
    /**
     * G-12 gap (behind `studio_workspace_v2`): the home project to add the new design to. The caller
     * needs edit rights there (else 404 PROJECT_NOT_FOUND); an archived project is 409
     * PROJECT_ARCHIVED. The room photo is linked into it as a `file` asset in the same transaction.
     * Not with a hand-off (`from_redesign_run_id`), which reuses an existing project.
     */
    home_project_id: id.optional(),
  })
  .strict()
  .refine(
    (b) =>
      [b.source_photo_set_id, b.source_file_id, b.from_redesign_run_id].filter(
        (v) => v !== undefined,
      ).length === 1,
    { message: 'exactly_one_source' },
  )
  .refine((b) => !(b.home_project_id && b.from_redesign_run_id), {
    message: 'home_project_with_handoff',
    path: ['home_project_id'],
  });
export type CreateWorkspaceProject = z.infer<typeof CreateWorkspaceProject>;

/** `PATCH /workspace/projects/:id`: at least one key. */
export const UpdateWorkspaceSettings = z
  .object({
    title: z.string().trim().min(1).max(80).optional(),
    settings: WorkspaceSettings.optional(),
  })
  .strict()
  .refine((b) => b.title !== undefined || b.settings !== undefined, {
    message: 'nothing_to_change',
  });
export type UpdateWorkspaceSettings = z.infer<typeof UpdateWorkspaceSettings>;

/** `POST /workspace/projects/:id/generations`: the server makes the nonce. */
/**
 * RR-8: an optional, qualitative budget band ("Simple", "Mid", "Premium"). Words only: no amount is
 * ever stored or shown. It is not part of `WorkspaceSettings` (installed phones parse the project
 * payload strictly); it rides on the generate request and in the room options route.
 */
export const WorkspaceBudgetBand = z.enum(['simple', 'mid', 'premium']);
export type WorkspaceBudgetBand = z.infer<typeof WorkspaceBudgetBand>;

export const GenerateConceptsRequest = z
  .object({
    settings: WorkspaceSettings,
    concepts: Concepts,
    regenerate: z.boolean().default(false),
    /**
     * RR-8 (optional, request only): the budget band for this generation. Absent uses the band saved
     * in the room options (none for a request from an older app); null asks for no band.
     */
    budget_band: WorkspaceBudgetBand.nullable().optional(),
  })
  .strict();
export type GenerateConceptsRequest = z.infer<typeof GenerateConceptsRequest>;

// `GET /workspace/styles`: ARD 07 moved the list (`WorkspaceStyleList`) to `style-specs.ts`.

// ---- AIA-5: the design report of one concept ---------------------------------------------------

/** AIA-5: whether a report line is something already in the room or a proposed change. */
export const DesignReportStatus = z.enum(['existing', 'proposed']);
export type DesignReportStatus = z.infer<typeof DesignReportStatus>;

/**
 * AIA-5: one colour of the concept's palette. `share` is the 60/30/10 part only when the style
 * library states one (it states none today, so it is null); `use` says where the colour goes, from
 * a why line that cites it, else a suggestion by lightness (`suggested` true).
 */
export const DesignReportColour = z
  .object({
    hex: Hex,
    name: z.string().min(1).max(40),
    share: z.union([z.literal(60), z.literal(30), z.literal(10)]).nullable(),
    use: z.string().min(1).max(200),
    suggested: z.boolean(),
  })
  .strict();
export type DesignReportColour = z.infer<typeof DesignReportColour>;

export const DesignReportLine = z
  .object({ text: z.string().min(1).max(200), status: DesignReportStatus })
  .strict();
export type DesignReportLine = z.infer<typeof DesignReportLine>;

/**
 * AIA-5: `GET /workspace/projects/:id/concepts/:outputId/report`. Built only from what the run
 * already stored (the spec's direction, the style library, the room reading, the keep list); no
 * new AI call and no price (no catalogue data is linked to a concept). A new route rather than a
 * new key on `WorkspaceConcept`, because installed builds parse `WorkspaceRun` strictly.
 */
export const ConceptDesignReport = z
  .object({
    output_id: id,
    concept_label: z.string().max(64).nullable(),
    style_slug: z.string().max(80).nullable(),
    style_name: z.string().max(40).nullable(),
    preservation: PreservationMode.nullable(),
    /** One or two sentences. */
    summary: z.string().min(1).max(400),
    palette: z.array(DesignReportColour).max(6),
    materials: z.array(DesignReportLine).max(10),
    lighting: z
      .object({
        ambient: z.array(z.string().min(1).max(200)).max(3),
        task: z.array(z.string().min(1).max(200)).max(3),
        accent: z.array(z.string().min(1).max(200)).max(3),
      })
      .strict(),
    /** What stays as it is in the room (fixed elements, furniture, sacred objects, the keep list). */
    kept: z.array(DesignReportLine).max(16),
    /** What the concept proposes to change (every line `proposed`). */
    changes: z.array(DesignReportLine).max(12),
    notes: z.array(z.string().min(1).max(200)).max(6),
  })
  .strict();
export type ConceptDesignReport = z.infer<typeof ConceptDesignReport>;
