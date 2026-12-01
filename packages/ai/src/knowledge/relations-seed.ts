import {
  STYLE_SPECS,
  WORKSPACE_ROOM_TYPE_LABELS,
  toRoomType,
  type KnowledgeRelationEndKind,
  type KnowledgeRelationPredicate,
  type KnowledgeRelationType,
} from '@tatva/contracts';
import { MATERIAL_CARDS } from '@tatva/core';

/**
 * IE-M4 seed 103: the design relations built from Tatva's own platform lists, the same way
 * `TATVA-INTELLIGENCE-ENGINE/tools/build-relations.mjs` builds `relations.v1.json`:
 * - `MATERIAL_CARDS` (`@tatva/core` design-knowledge): pairs with, avoid when, used for, finish,
 *   local look-alike, budget band;
 * - `STYLE_SPECS` (`@tatva/contracts` style-specs): suits room, uses material, avoids.
 * The material-taxonomy relations of that file (surface offers and the type tree) come from a
 * proposed file outside the platform, so they are not seeded. The Drive material library is never
 * read. A term is linked to a material key only on an exact key or name match; otherwise it stays
 * free text. Every row gets a one-sentence explanation in Tatva wording, the only form in which a
 * relation may reach a prompt. `packages/db/scripts/gen-ie-m4-relations-seed.mjs` prints these
 * rows; a test keeps the seed file equal to them.
 */
export interface RelationSeedItem {
  subject_kind: KnowledgeRelationEndKind;
  subject_key: string;
  predicate: KnowledgeRelationPredicate;
  object_kind: KnowledgeRelationEndKind | null;
  object_key: string | null;
  object_text: string | null;
  maps_to_kind: KnowledgeRelationEndKind | null;
  maps_to_key: string | null;
  knowledge_type: KnowledgeRelationType;
  explanation: string;
  source: string;
}

const CARD_SOURCE = 'packages/core/src/design-knowledge.ts#MATERIAL_CARDS';
const STYLE_SOURCE = 'packages/contracts/src/style-specs.ts#STYLE_SPECS';

const sentence = (s: string) => {
  const t = s.trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
};
const lower = (s: string) => s.trim().toLowerCase();
const words = (s: string) => s.replace(/[-_]+/g, ' ').trim();

/** The same split and exact match as build-relations.mjs. */
const split = (s: string) =>
  s
    .split(/,|\band\b/)
    .map((x) => x.trim())
    .filter(Boolean);

function cardKeyFor(term: string): string | null {
  const t = lower(term);
  for (const [slug, c] of Object.entries(MATERIAL_CARDS))
    if (t === slug || t === c.name.toLowerCase()) return slug;
  return null;
}

const base = {
  object_kind: null,
  object_key: null,
  object_text: null,
  maps_to_kind: null,
  maps_to_key: null,
} as const;

function materialRelations(): RelationSeedItem[] {
  return Object.entries(MATERIAL_CARDS).flatMap(([slug, c]): RelationSeedItem[] => {
    const subject = { subject_kind: 'material', subject_key: slug } as const;
    const source = `${CARD_SOURCE}.${slug}`;
    const rec = { knowledge_type: 'design_recommendation', source } as const;
    const text = (
      predicate: KnowledgeRelationPredicate,
      object: string,
      explanation: string,
    ): RelationSeedItem => ({
      ...subject,
      predicate,
      ...base,
      object_text: object,
      ...rec,
      explanation,
    });
    const pairs = split(c.pairs).map((term): RelationSeedItem => {
      const key = cardKeyFor(term);
      return {
        ...subject,
        predicate: 'pairs_with',
        ...base,
        ...(key ? { object_kind: 'material', object_key: key } : { object_text: term }),
        ...rec,
        explanation: `${c.name} pairs well with ${lower(term)}.`,
      };
    });
    return [
      ...pairs,
      text('avoid_when', c.avoid, `${c.name}: avoid ${sentence(c.avoid)}`),
      text('used_for', c.use, `${c.name} suits ${sentence(c.use)}`),
      text('finish', c.finish, `${c.name} usually takes a ${c.finish} finish.`),
      text(
        'local_look_alike',
        c.local,
        `Local option for the ${lower(c.name)} look: ${sentence(c.local)}`,
      ),
      text('budget_band', c.band, `${c.name} sits in the ${lower(c.band)} budget band.`),
    ];
  });
}

function styleRelations(): RelationSeedItem[] {
  return STYLE_SPECS.flatMap((s): RelationSeedItem[] => {
    const subject = { subject_kind: 'style', subject_key: s.slug } as const;
    const pref = {
      knowledge_type: 'style_preference',
      source: `${STYLE_SOURCE}.${s.slug}`,
    } as const;
    const rooms = s.best_room_types.map((room): RelationSeedItem => ({
      ...subject,
      predicate: 'suits_room',
      ...base,
      object_kind: 'workspace_room_type',
      object_key: room,
      maps_to_kind: 'room_type',
      maps_to_key: toRoomType(room),
      ...pref,
      explanation: `${s.display_name} suits this room: ${lower(WORKSPACE_ROOM_TYPE_LABELS[room])}.`,
    }));
    const materials = s.materials.map((m): RelationSeedItem => {
      const key = cardKeyFor(m);
      return {
        ...subject,
        predicate: 'uses_material',
        ...base,
        ...(key ? { object_kind: 'material', object_key: key } : { object_text: m }),
        ...pref,
        explanation: `${s.display_name} often uses ${words(m)}.`,
      };
    });
    const avoids = s.avoid.map((a): RelationSeedItem => ({
      ...subject,
      predicate: 'avoids',
      ...base,
      object_text: a,
      ...pref,
      explanation: `${s.display_name} usually avoids ${sentence(a)}`,
    }));
    return [...rooms, ...materials, ...avoids];
  });
}

/** Every seed 103 row, in seed order (material cards, then style specs). */
export const RELATION_SEED_ITEMS: readonly RelationSeedItem[] = [
  ...materialRelations(),
  ...styleRelations(),
];
