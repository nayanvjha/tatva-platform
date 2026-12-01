import type {
  KnowledgeRelationEndKind,
  KnowledgeRelationPredicate,
  KnowledgeRelationType,
} from '@tatva/contracts';

/**
 * IE-M4: formats approved design relations into one compact prompt block, `<tatva_relations>`,
 * placed after the knowledge block. A relation only enters the block with its explanation: a row
 * whose explanation is empty after cleaning is dropped. The block is cache stable (sorted, no ids
 * or timestamps, duplicates dropped). Lines are labelled with the relation and its knowledge type
 * and source list, and the intro says these are recommendations and preferences, never rules.
 */
export interface RelationContextItem {
  subject_kind: KnowledgeRelationEndKind;
  subject_key: string;
  predicate: KnowledgeRelationPredicate;
  object_kind: KnowledgeRelationEndKind | null;
  object_key: string | null;
  object_text: string | null;
  maps_to_key?: string | null;
  knowledge_type: KnowledgeRelationType;
  explanation: string;
  source: string;
}

export const RELATIONS_BLOCK_MAX_ITEMS = 12;
export const RELATIONS_BLOCK_MAX_EXPLANATION = 240;
export const RELATIONS_BLOCK_MAX_CHARS = 2_500;

const OPEN = '<tatva_relations>';
const CLOSE = '</tatva_relations>';
const INTRO =
  'Design relations from Tatva lists, each with why it holds. They are design recommendations and style ' +
  'preferences, not rules or building codes; the member and the room come first.';

/** The order a relation is worth showing in, most useful first. */
export const RELATION_PREDICATE_ORDER: readonly KnowledgeRelationPredicate[] = [
  'pairs_with',
  'uses_material',
  'avoids',
  'avoid_when',
  'suits_room',
  'used_for',
  'finish',
  'local_look_alike',
  'budget_band',
];

function flat(s: string, max: number): string {
  const t = s
    .replace(/<\/?\s*tatva_relations\s*>/gi, ' ')
    // eslint-disable-next-line no-control-regex -- removing control characters is the point
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

const objectLabel = (r: RelationContextItem) =>
  r.object_kind && r.object_key
    ? `${r.object_kind}/${r.object_key}`
    : `"${flat(r.object_text ?? '', 60)}"`;

export const relationLabel = (r: RelationContextItem) =>
  `${r.subject_kind}/${r.subject_key} ${r.predicate} ${objectLabel(r)}`;

function sourceLabel(source: string): string {
  if (source.startsWith('packages/core/src/design-knowledge.ts#MATERIAL_CARDS'))
    return 'material card';
  if (source.startsWith('packages/contracts/src/style-specs.ts#STYLE_SPECS')) return 'style spec';
  return 'Tatva list';
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function compareRelations(a: RelationContextItem, b: RelationContextItem): number {
  return (
    RELATION_PREDICATE_ORDER.indexOf(a.predicate) - RELATION_PREDICATE_ORDER.indexOf(b.predicate) ||
    cmp(a.subject_kind, b.subject_kind) ||
    cmp(a.subject_key, b.subject_key) ||
    cmp(objectLabel(a), objectLabel(b))
  );
}

/**
 * The prompt block for a set of relations, or '' for none. Sorted by predicate usefulness, then
 * subject and object; at most `RELATIONS_BLOCK_MAX_ITEMS` lines and `RELATIONS_BLOCK_MAX_CHARS`
 * characters.
 */
export function relationsContextBlock(items: readonly RelationContextItem[]): string {
  const seen = new Set<string>();
  const sorted = [...items].sort(compareRelations).filter((r) => {
    const k = relationLabel(r);
    if (seen.has(k) || !flat(r.explanation ?? '', RELATIONS_BLOCK_MAX_EXPLANATION)) return false;
    seen.add(k);
    return true;
  });
  const lines: string[] = [];
  let size = OPEN.length + INTRO.length + CLOSE.length + 2;
  for (const r of sorted.slice(0, RELATIONS_BLOCK_MAX_ITEMS)) {
    const line = `- [${relationLabel(r)}, ${r.knowledge_type}, ${sourceLabel(r.source)}] ${flat(r.explanation, RELATIONS_BLOCK_MAX_EXPLANATION)}`;
    if (size + line.length + 1 > RELATIONS_BLOCK_MAX_CHARS) break;
    lines.push(line);
    size += line.length + 1;
  }
  if (!lines.length) return '';
  return [OPEN, INTRO, ...lines, CLOSE].join('\n');
}
