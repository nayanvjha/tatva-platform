import {
  DESIGN_SPEC_MAX_OPEN_ITEMS,
  DESIGN_SPEC_MAX_PIECES,
  deriveDesignStatus,
  type DesignStatusInput,
  styleSpec,
  type ConceptDirection,
  type DesignOutputStatus,
  type DesignSceneAny,
  type DesignSpec,
  type DesignSpecKnowledgeNote,
  type DesignSpecMaterial,
  type DesignSpecMeasure,
  type DesignSpecOpenItem,
  type DesignSpecPiece,
  type DesignSpecSize,
  type FurnitureCategory,
  type GenerationSpec,
  type Measurement,
  type MeasurementState,
  type RoomType,
} from '@tatva/contracts';
import { conceptPieces, type ConceptPiece } from './from-concept';
import { libraryItem, libraryMaterial } from './library';

/**
 * AI3-08: `buildDesignSpec`, the dimensioned design specification of one workspace project. Pure:
 * the API reads the project (the concept it follows, the room made from it, catalogue matches,
 * knowledge notes) and hands them in; the PDF job prints the stored result. Nothing here invents a
 * size (North Star P5, P8): a piece takes its size from the room, one catalogue product with one
 * size, or a Tatva demo template, and says which; a piece nothing can size is an open item.
 */

/** AI3-02: the status of one room made from a concept (moved here from the API in AI3-08). */
export function roomDesignStatus(
  scene: DesignSceneAny | null,
  /** AI3-10: the room's recorded approvals and its Tatva check result, when known. */
  extra: Pick<DesignStatusInput, 'approvals' | 'validation'> = {},
): DesignOutputStatus {
  if (!scene) return deriveDesignStatus({ hasDesign: true, sizes: [], ...extra });
  const room = scene.room;
  const sizes: MeasurementState[] = [room.width, room.depth, room.ceiling_height]
    .filter(Boolean)
    .map((m) => m.state);
  for (const o of room.openings ?? []) if (o.width) sizes.push(o.width.state);
  for (const o of scene.objects ?? []) if (/^concept-\d{1,2}$/.test(o.id)) sizes.push('estimated');
  return deriveDesignStatus({ hasDesign: true, sizes, ...extra });
}

export interface DesignSpecConceptInput {
  outputId: string;
  label: string | null;
  /** The concept's direction in its generation spec, when the spec stored one. */
  direction: ConceptDirection | null;
  spec: GenerationSpec | null;
  /** The room type the pieces are matched for; null allows every category. */
  roomType: RoomType | null;
}

export interface DesignSpecRoomInput {
  designProjectId: string;
  title: string;
  scene: DesignSceneAny;
}

/** A catalogue match (RR-7) as the builder needs it. */
export interface DesignSpecProductInput {
  id: string;
  name: string;
  brand: string;
  category: string;
  size: {
    min_width_mm: number;
    max_width_mm: number;
    min_depth_mm: number;
    max_depth_mm: number;
    min_height_mm: number;
    max_height_mm: number;
  };
  size_count: number;
}

export interface DesignSpecInput {
  projectId: string;
  concept: DesignSpecConceptInput | null;
  room: DesignSpecRoomInput | null;
  products?: readonly DesignSpecProductInput[];
  /** Knowledge notes keyed by `specMaterialKey(name)`. */
  knowledge?: ReadonlyMap<string, DesignSpecKnowledgeNote>;
}

const CONCEPT_REF = /^concept-\d{1,2}$/;
const ROOM_NOTE = 'Size set in the room designer. Not confirmed as measured.';
const TEMPLATE_NOTE = 'Tatva demo template size, not a product.';
const CONCEPT_NOTE = 'Estimated from the Tatva AI concept with a Tatva template size.';
const CATALOGUE_NOTE = 'Size of a similar catalogue product.';
const NO_SIZE_NOTE = 'Tatva cannot size this yet.';

/** The key a knowledge note is looked up by: the material name in lower case. */
export function specMaterialKey(name: string): string {
  return name.trim().toLowerCase();
}

const human = (slug: string) => {
  const t = slug.replace(/[_-]+/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const clip = (s: string, max: number) => (s.length <= max ? s : s.slice(0, max).trimEnd());

const sizeOf = (o: { width_mm: number; depth_mm: number; height_mm: number }): DesignSpecSize => ({
  width_mm: o.width_mm,
  depth_mm: o.depth_mm,
  height_mm: o.height_mm,
});

const measure = (m: Measurement): DesignSpecMeasure => ({ value_mm: m.value_mm, state: m.state });

/** The concept's furniture words: the direction's, else its style's (as T2-7b reads them). */
function conceptLines(c: DesignSpecConceptInput): string[] {
  const lines = c.direction?.furniture_language?.length
    ? c.direction.furniture_language
    : (styleSpec(c.direction?.style_slug ?? c.spec?.style_slug ?? null)?.furniture_language ?? []);
  return [...lines];
}

function conceptStyle(c: DesignSpecConceptInput): string | null {
  return c.direction?.style_slug ?? c.spec?.style_slug ?? null;
}

/** One catalogue product in this category with exactly one size, else null. */
function catalogueFor(
  category: FurnitureCategory,
  products: readonly DesignSpecProductInput[],
): DesignSpecProductInput | null {
  return (
    products.find(
      (p) =>
        p.category === category &&
        p.size_count === 1 &&
        p.size.min_width_mm === p.size.max_width_mm &&
        p.size.min_depth_mm === p.size.max_depth_mm &&
        p.size.min_height_mm === p.size.max_height_mm &&
        p.size.min_width_mm > 0 &&
        p.size.min_depth_mm > 0 &&
        p.size.min_height_mm > 0,
    ) ?? null
  );
}

/** A concept piece that is not standing in a room: catalogue, template or no size. */
function looseConceptPiece(
  piece: ConceptPiece,
  products: readonly DesignSpecProductInput[],
): DesignSpecPiece {
  const base = {
    ref: piece.ref,
    name: clip(piece.phrase, 80),
    category: piece.category,
    placed: false,
  };
  const product = piece.category ? catalogueFor(piece.category, products) : null;
  if (product) {
    return {
      ...base,
      size: {
        width_mm: product.size.min_width_mm,
        depth_mm: product.size.min_depth_mm,
        height_mm: product.size.min_height_mm,
      },
      source: 'catalogue',
      source_note: CATALOGUE_NOTE,
      product: { id: product.id, name: clip(product.name, 200), brand: clip(product.brand, 120) },
    };
  }
  if (piece.item) {
    return {
      ...base,
      size: sizeOf(piece.item),
      source: 'template_estimate',
      source_note: CONCEPT_NOTE,
      product: null,
    };
  }
  return { ...base, size: null, source: null, source_note: NO_SIZE_NOTE, product: null };
}

/** A piece standing in the room: its size is the room's (one geometry, North Star P2). */
function roomPiece(
  o: DesignSceneAny['objects'][number],
  concept: Map<string, ConceptPiece>,
): DesignSpecPiece {
  const fromConcept = CONCEPT_REF.test(o.id) ? concept.get(o.id) : undefined;
  const base = {
    ref: o.id,
    name: clip(fromConcept?.phrase ?? o.label, 80),
    category: o.category,
    size: sizeOf(o),
    product: null,
    placed: true,
  };
  if (CONCEPT_REF.test(o.id)) {
    return { ...base, source: 'template_estimate', source_note: CONCEPT_NOTE };
  }
  const item = libraryItem(o.catalog_id);
  if (item && item.verification !== 'demo_template') {
    const same =
      item.width_mm === o.width_mm &&
      item.depth_mm === o.depth_mm &&
      item.height_mm === o.height_mm;
    if (same) return { ...base, source: 'catalogue', source_note: clip(item.source_note, 160) };
  }
  const template =
    item &&
    item.width_mm === o.width_mm &&
    item.depth_mm === o.depth_mm &&
    item.height_mm === o.height_mm;
  return {
    ...base,
    source: 'template_estimate',
    source_note: template ? TEMPLATE_NOTE : ROOM_NOTE,
  };
}

const ROOM_SIZE_WORDS = {
  width: 'Room width',
  depth: 'Room depth',
  ceiling_height: 'Ceiling height',
} as const;

function openItems(
  input: DesignSpecInput,
  pieces: readonly DesignSpecPiece[],
): DesignSpecOpenItem[] {
  const out: DesignSpecOpenItem[] = [];
  if (!input.concept && !input.room) {
    out.push({
      kind: 'no_concept',
      ref: null,
      text: 'No design yet. Make a Tatva AI design first.',
    });
  }
  const room = input.room?.scene.room;
  if (!room) {
    if (input.concept) {
      out.push({
        kind: 'no_room',
        ref: null,
        text: 'No room with sizes yet. Plan this room in 3D and type the room sizes.',
      });
    }
  } else {
    for (const key of ['width', 'depth', 'ceiling_height'] as const) {
      if (room[key].state !== 'site_verified') {
        out.push({
          kind: 'room_not_measured',
          ref: `room.${key}`,
          text: `${ROOM_SIZE_WORDS[key]} is not measured on site yet.`,
        });
      }
    }
    for (const o of room.openings) {
      if (o.width.state !== 'site_verified') {
        out.push({
          kind: 'room_not_measured',
          ref: o.id,
          text: `${o.kind === 'door' ? 'Door' : 'Window'} on the ${o.wall} wall: width not measured on site.`,
        });
      }
    }
  }
  for (const p of pieces) {
    if (!p.size) {
      out.push({ kind: 'piece_no_size', ref: p.ref, text: clip(`${p.name}: no size yet.`, 200) });
    } else if (p.source === 'catalogue' && p.product) {
      // A similar product's size: the member has not chosen that product.
      out.push({
        kind: 'piece_estimated',
        ref: p.ref,
        text: clip(`${p.name}: size of a similar product. Confirm the product you choose.`, 200),
      });
    } else if (p.source === 'template_estimate') {
      out.push({
        kind: 'piece_estimated',
        ref: p.ref,
        text: clip(`${p.name}: estimated size. Confirm the real size.`, 200),
      });
    }
  }
  return out.slice(0, DESIGN_SPEC_MAX_OPEN_ITEMS);
}

function materials(input: DesignSpecInput): DesignSpecMaterial[] {
  const out: DesignSpecMaterial[] = [];
  const seen = new Set<string>();
  const note = (name: string) => input.knowledge?.get(specMaterialKey(name)) ?? null;
  const add = (m: Omit<DesignSpecMaterial, 'note'>) => {
    const key = `${m.surface}:${specMaterialKey(m.name)}`;
    if (seen.has(key) || out.length >= 20) return;
    seen.add(key);
    out.push({ ...m, name: clip(m.name, 80), note: note(m.name) });
  };
  const scene = input.room?.scene;
  const set = new Set<string>();
  if (scene) {
    const lib = (surface: DesignSpecMaterial['surface'], materialId: string | null) => {
      const m = libraryMaterial(materialId);
      if (!m) return;
      set.add(surface);
      add({ surface, name: m.label, material_id: m.id, source: 'room' });
    };
    lib('floor', scene.room.floor_material_id);
    lib('walls', scene.room.wall_material_id);
    lib('ceiling', scene.ceiling.material_id);
    for (const o of scene.objects) lib('furniture', o.material_id);
  }
  const chosen = input.concept?.spec?.materials;
  if (chosen?.floor && !set.has('floor')) {
    add({
      surface: 'floor',
      name: chosen.floor === 'keep' ? 'Keep the existing floor' : human(chosen.floor),
      material_id: null,
      source: 'concept',
    });
  }
  if (chosen?.walls && !set.has('walls')) {
    add({
      surface: 'walls',
      name: chosen.walls === 'keep' ? 'Keep the existing walls' : human(chosen.walls),
      material_id: null,
      source: 'concept',
    });
  }
  // The concept's material words name no surface, so none is assigned to one.
  for (const slug of input.concept?.direction?.materials ?? []) {
    add({ surface: 'not_set', name: human(slug), material_id: null, source: 'concept' });
  }
  return out;
}

/** Every material name the spec lists, so the caller can look up knowledge notes for them. */
export function designSpecMaterialNames(input: DesignSpecInput): string[] {
  return materials({ ...input, knowledge: undefined }).map((m) => m.name);
}

export function buildDesignSpec(input: DesignSpecInput): DesignSpec {
  const products = input.products ?? [];
  const concept = input.concept;
  const scene = input.room?.scene ?? null;
  const cPieces = concept
    ? conceptPieces(
        conceptLines(concept),
        scene ? input.room!.scene.room.room_type : concept.roomType,
        conceptStyle(concept),
      )
    : [];
  const byRef = new Map(cPieces.map((p) => [p.ref, p]));
  const pieces: DesignSpecPiece[] = [];
  if (scene) {
    for (const o of scene.objects) pieces.push(roomPiece(o, byRef));
    const inRoom = new Set(scene.objects.map((o) => o.id));
    for (const p of cPieces) if (!inRoom.has(p.ref)) pieces.push(looseConceptPiece(p, products));
  } else {
    for (const p of cPieces) pieces.push(looseConceptPiece(p, products));
  }
  const kept = pieces.slice(0, DESIGN_SPEC_MAX_PIECES);
  const room = input.room;
  return {
    project_id: input.projectId,
    concept: concept ? { output_id: concept.outputId, label: concept.label } : null,
    room: room
      ? {
          design_project_id: room.designProjectId,
          title: clip(room.title, 200),
          width: measure(room.scene.room.width),
          depth: measure(room.scene.room.depth),
          ceiling_height: measure(room.scene.room.ceiling_height),
          openings: room.scene.room.openings.map((o) => ({
            id: o.id,
            kind: o.kind,
            wall: o.wall,
            width: measure(o.width),
            height_mm: o.height_mm,
          })),
        }
      : null,
    pieces: kept,
    materials: materials(input),
    lighting_points:
      scene && scene.schema_version === 2
        ? scene.services
            .filter((s) => s.kind === 'switch_board')
            .map((s) => ({
              id: s.id,
              kind: 'switch_board' as const,
              wall: s.wall,
              position: measure(s.position),
              height_mm: s.height_mm,
            }))
        : [],
    lighting_ideas: (concept?.direction?.lighting ?? []).slice(0, 3).map((l) => clip(l, 200)),
    open_items: openItems(input, kept),
    // The status the chips show for the same thing (AI3-02): the room's, else the concept's.
    design_status: scene ? roomDesignStatus(scene) : deriveDesignStatus({ hasDesign: false }),
  };
}
