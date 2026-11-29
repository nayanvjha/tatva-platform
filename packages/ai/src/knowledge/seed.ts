import type { KnowledgeBasis, KnowledgeBudgetBand, KnowledgeKind } from '@tatva/contracts';
import { STYLE_SPECS } from '@tatva/contracts';
import {
  MATERIAL_CARDS,
  PALETTE_ROLE_JOB,
  PALETTE_ROLE_LABEL,
  type BudgetBand,
  type PaletteRole,
} from '@tatva/core';

/**
 * AI3-04 seed 094: the knowledge rows built from code that is live today, so the knowledge engine
 * starts with exactly what Tatva already says (no new figures, no standard text).
 * - `material`: one row per card in `MATERIAL_CARDS` (`@tatva/core` design-knowledge, T2-2).
 * - `palette`: one row per palette role (`PALETTE_ROLE_LABEL` and `PALETTE_ROLE_JOB`).
 * - `style`: one row per workspace style spec (`STYLE_SPECS`, the same specs as seed 064).
 * - `lighting`: one row per style, its lighting approach.
 * None of these sources carries a basis, and none was reviewed against a measured or standard
 * source, so every row is `assumption`. `packages/db/scripts/gen-ai3-knowledge-seed.mjs` prints
 * these rows; a test keeps the seed file equal to them.
 */
export interface KnowledgeSeedItem {
  kind: KnowledgeKind;
  key: string;
  title: string;
  body: string;
  value: Record<string, unknown>;
  basis: KnowledgeBasis;
  source_id: string;
  tags: string[];
  room_types: string[];
  styles: string[];
  materials: string[];
  budget_band: KnowledgeBudgetBand | null;
}

const BAND: Readonly<Record<BudgetBand, KnowledgeBudgetBand>> = {
  Economy: 'economy',
  Mid: 'mid',
  Premium: 'premium',
};

const ROLE_TITLE: Readonly<Record<PaletteRole, string>> = {
  main: 'Main colour',
  secondary: 'Secondary colour',
  accent: 'Accent colour',
  anchor: 'Anchor colour',
  support: 'Support colour',
};

const PALETTE_ROLES: readonly PaletteRole[] = ['main', 'secondary', 'accent', 'anchor', 'support'];

const sentence = (s: string) => {
  const t = s.trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
};
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const list = (xs: readonly string[]) => xs.join('; ');

function materialRows(): KnowledgeSeedItem[] {
  return Object.entries(MATERIAL_CARDS)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([slug, c]) => ({
      kind: 'material',
      key: slug,
      title: c.name,
      body: [
        `${c.name}: ${c.finish} finish.`,
        `Use for ${sentence(c.use)}`,
        `Pairs with ${sentence(c.pairs)}`,
        `Avoid ${sentence(c.avoid)}`,
        `Local option: ${sentence(c.local)}`,
      ].join(' '),
      value: { ...c },
      basis: 'assumption',
      source_id: `packages/core/src/design-knowledge.ts#MATERIAL_CARDS.${slug}`,
      tags: ['material', slug],
      room_types: [],
      styles: [],
      materials: [slug],
      budget_band: BAND[c.band],
    }));
}

function paletteRows(): KnowledgeSeedItem[] {
  return PALETTE_ROLES.map((role) => ({
    kind: 'palette',
    key: `role.${role}`,
    title: ROLE_TITLE[role],
    body: `${PALETTE_ROLE_JOB[role]} Label: ${PALETTE_ROLE_LABEL[role]}.`,
    value: { role, label: PALETTE_ROLE_LABEL[role] },
    basis: 'assumption',
    source_id: `packages/core/src/design-knowledge.ts#paletteRoles.${role}`,
    tags: ['palette', 'colour', role],
    room_types: [],
    styles: [],
    materials: [],
    budget_band: null,
  }));
}

function styleRows(): KnowledgeSeedItem[] {
  return [...STYLE_SPECS]
    .sort((a, b) => a.slug.localeCompare(b.slug))
    .flatMap((s): KnowledgeSeedItem[] => [
      {
        kind: 'style',
        key: s.slug,
        title: s.display_name,
        body: [
          sentence(s.summary),
          `Furniture: ${sentence(list(s.furniture_language))}`,
          `Materials: ${sentence(s.materials.map((m) => m.replace(/[-_]+/g, ' ')).join(', '))}`,
          `Avoid: ${sentence(list(s.avoid))}`,
          `In Indian homes: ${sentence(list(s.indian_context))}`,
        ].join(' '),
        value: { ...s },
        basis: 'assumption',
        source_id: `packages/contracts/src/style-specs.ts#${s.slug}`,
        tags: ['style', ...s.textures],
        room_types: [...s.best_room_types],
        styles: [s.slug],
        materials: [...s.materials],
        budget_band: null,
      },
      {
        kind: 'lighting',
        key: `style.${s.slug}`,
        title: `${s.display_name} lighting`,
        body: `${cap(sentence(list(s.lighting_approach)))}`,
        value: { lighting_approach: [...s.lighting_approach] },
        basis: 'assumption',
        source_id: `packages/contracts/src/style-specs.ts#${s.slug}.lighting_approach`,
        tags: ['lighting'],
        room_types: [...s.best_room_types],
        styles: [s.slug],
        materials: [],
        budget_band: null,
      },
    ]);
}

/** Every seed 094 row, in seed order (material, palette, then style with its lighting row). */
export const KNOWLEDGE_SEED_ITEMS: readonly KnowledgeSeedItem[] = [
  ...materialRows(),
  ...paletteRows(),
  ...styleRows(),
];
