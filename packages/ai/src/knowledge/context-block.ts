import type { KnowledgeBasis, KnowledgeKind } from '@tatva/contracts';

/**
 * AI3-04: formats retrieved knowledge items into one compact prompt block. Not wired into a live
 * prompt yet (the AI3-05 router will). The block is cache stable: the same set of items gives the
 * same bytes whatever order retrieval returned them in (sorted by kind, key, region, version;
 * duplicates dropped; no ids, scores or timestamps), so it can sit in a cached system block.
 * Each line is labelled `kind/key@vN` for citations, with its basis so the model knows how sure a
 * note is. Bodies are flattened to one line and the block's own tags are removed from them.
 */
export interface KnowledgeContextItem {
  kind: KnowledgeKind;
  key: string;
  version: number;
  region?: string | null;
  title: string;
  body: string;
  basis: KnowledgeBasis;
}

export const KNOWLEDGE_BLOCK_MAX_ITEMS = 12;
export const KNOWLEDGE_BLOCK_MAX_BODY = 400;
export const KNOWLEDGE_BLOCK_MAX_CHARS = 4_000;

const KIND_ORDER: readonly KnowledgeKind[] = [
  'style',
  'palette',
  'material',
  'lighting',
  'ceiling',
  'wall',
  'furniture_size',
  'principle',
];

const OPEN = '<tatva_knowledge>';
const CLOSE = '</tatva_knowledge>';
const INTRO =
  'Reference notes from the Tatva knowledge base. Use them as design guidance, not as facts about this room. ' +
  'Basis says how sure each note is: assumption notes are Tatva defaults that no one has checked.';

/** One line of plain text: no tags of this block, no control characters, single spaces. */
function flat(s: string, max: number): string {
  const t = s
    .replace(/<\/?\s*tatva_knowledge\s*>/gi, ' ')
    // eslint-disable-next-line no-control-regex -- removing control characters is the point
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

const label = (i: KnowledgeContextItem) =>
  `${i.kind}/${i.key}${i.region ? `:${i.region}` : ''}@v${i.version}`;

function compare(a: KnowledgeContextItem, b: KnowledgeContextItem): number {
  return (
    KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
    (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) ||
    (a.region ?? '').localeCompare(b.region ?? '') ||
    a.version - b.version
  );
}

/**
 * The prompt block for a set of items, or '' for none. At most `KNOWLEDGE_BLOCK_MAX_ITEMS` items
 * (the first in sorted order), each body cut to `KNOWLEDGE_BLOCK_MAX_BODY` characters, and lines
 * stop before the block passes `KNOWLEDGE_BLOCK_MAX_CHARS`.
 * The caps drop by sort order, not relevance: callers trim retrieved hits by score first.
 */
export function knowledgeContextBlock(items: readonly KnowledgeContextItem[]): string {
  const seen = new Set<string>();
  const sorted = [...items].sort(compare).filter((i) => {
    const k = label(i);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const lines: string[] = [];
  let size = OPEN.length + INTRO.length + CLOSE.length + 2;
  for (const i of sorted.slice(0, KNOWLEDGE_BLOCK_MAX_ITEMS)) {
    const line = `- [${label(i)}, basis ${i.basis}] ${flat(i.title, 120)}: ${flat(i.body, KNOWLEDGE_BLOCK_MAX_BODY)}`;
    if (size + line.length + 1 > KNOWLEDGE_BLOCK_MAX_CHARS) break;
    lines.push(line);
    size += line.length + 1;
  }
  if (!lines.length) return '';
  return [OPEN, INTRO, ...lines, CLOSE].join('\n');
}
