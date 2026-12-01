import type { ChatFigure, ChatToolName, FigureBasis } from '@tatva/contracts';
import { PROJECT_CHAT_MAX_FIGURES } from '@tatva/contracts';

/**
 * AI3-06: the number guard of a tool turn. The model writes a figure only as a citation of a tool
 * result (`{r1.n2}`); code writes the value and unit, so a figure the member sees always came from
 * the engine. A sentence with a citation that names no result number, or with any other digit (other
 * than the context's allowed counts such as version numbers), is removed whole. Pure: no database.
 */

/** One number a tool produced, with the citation the model may use. */
export interface ToolNumber {
  ref: string;
  value: number;
  unit: ChatFigure['unit'];
  label: string;
  basis: FigureBasis;
}

/** One engine tool's answer, as kept for the turn and (compactly) sent back to the model. */
export interface ChatToolResult {
  /** `r1` to `r4`, in the order the tools ran. */
  id: string;
  tool: ChatToolName;
  status: 'ok' | 'needs_room' | 'not_found' | 'refused';
  numbers: ToolNumber[];
  /** Compact facts for the model (words only; numbers are in `numbers`). */
  facts: unknown;
}

/** Code-owned copy when every sentence of a reply was removed (no digit, no em dash). */
export const FIGURES_REMOVED_REPLY =
  'I could not back that answer with figures from your room, so I have left them out. Ask me again in other words.';

const CITE_RE = /\{\s*(r[1-9]\.n\d{1,2})\s*\}/g;
/** A unit the model may still write after a citation; code writes its own. */
const UNIT_AFTER =
  /^\s*(?:mm|millimet(?:re|er)s?|cm|m²|m2|sq\.?\s*m|square\s+met(?:re|er)s?|met(?:re|er)s?|m|%|per\s?cent|nos)(?![a-z0-9])/i;
const DIGITS_RE = /\d+(?:[.,]\d+)?/g;
/** The words the guards read in place of a cited figure (no digit, so the reply guard passes it). */
const PLACEHOLDER = 'the figure';

const UNIT_WORD: Record<ChatFigure['unit'], string> = {
  mm: ' mm',
  m: ' m',
  m2: ' m²',
  nos: '',
  pct: '%',
};

export function formatFigure(n: Pick<ToolNumber, 'value' | 'unit'>): string {
  const v = Number.isInteger(n.value) ? n.value : Math.round(n.value * 100) / 100;
  return `${v.toLocaleString('en-IN')}${UNIT_WORD[n.unit]}`;
}

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface CitedReply {
  /** The kept sentences with each figure as plain words, for the reply guard. */
  guardText: string;
  /** What the member reads: kept sentences with the engine's values and units. */
  text: string;
  figures: ChatFigure[];
  /** Sentences removed for an uncited or unknown number. */
  removed: number;
}

/**
 * Checks every number in `reply` against the tool results. `allowed` are the counts the context
 * already gave (concept count, uses left, version numbers): they may stand without a citation.
 */
export function citeReply(
  reply: string,
  results: readonly ChatToolResult[],
  allowed: readonly number[] = [],
): CitedReply {
  const byRef = new Map<string, { n: ToolNumber; tool: ChatToolName }>();
  for (const r of results) for (const n of r.numbers) byRef.set(n.ref, { n, tool: r.tool });
  const ok = new Set(allowed.map((n) => String(n)));
  const guard: string[] = [];
  const shown: string[] = [];
  const figures = new Map<string, ChatFigure>();
  let removed = 0;

  for (const sentence of sentences(reply)) {
    let unknown = false;
    const refs: string[] = [];
    const plain = sentence.replace(CITE_RE, (_m, ref: string) => {
      if (!byRef.has(ref)) unknown = true;
      refs.push(ref);
      return `\uE000${refs.length - 1}\uE000`;
    });
    // Drop a unit the model wrote after a citation; code writes the unit.
    const noUnits = plain.replace(
      /\uE000(\d+)\uE000([^\uE000]*)/g,
      (_m, i: string, rest: string) => {
        const after = rest.replace(UNIT_AFTER, '');
        return `\uE000${i}\uE000${after}`;
      },
    );
    const words = noUnits.replace(/\uE000\d+\uE000/g, '');
    const stray = (words.match(DIGITS_RE) ?? []).filter((d) => !ok.has(d));
    if (unknown || stray.length) {
      removed += 1;
      continue;
    }
    guard.push(noUnits.replace(/\uE000\d+\uE000/g, PLACEHOLDER));
    shown.push(
      noUnits.replace(/\uE000(\d+)\uE000/g, (_m, i: string) => {
        const hit = byRef.get(refs[Number(i)]!)!;
        if (figures.size < PROJECT_CHAT_MAX_FIGURES && !figures.has(hit.n.ref)) {
          figures.set(hit.n.ref, {
            ref: hit.n.ref,
            tool: hit.tool,
            value: hit.n.value,
            unit: hit.n.unit,
            label: hit.n.label.slice(0, 80),
            basis: hit.n.basis,
          });
        }
        return formatFigure(hit.n);
      }),
    );
  }

  if (!shown.length) {
    return { guardText: '', text: FIGURES_REMOVED_REPLY, figures: [], removed };
  }
  return {
    guardText: guard.join(' '),
    text: shown.join(' '),
    figures: [...figures.values()],
    removed,
  };
}

/**
 * AI3-06: a planned-change line on a tool turn may not carry a figure either (no citation is
 * written into it): citations and numbers other than the allowed counts are taken out with the unit
 * after them. Empty when nothing but the figure was there.
 */
export function stripFigures(line: string, allowed: readonly number[] = []): string {
  const ok = new Set(allowed.map((n) => String(n)));
  const UNIT =
    '(?:\\s*(?:mm|millimet(?:re|er)s?|cm|m²|m2|sq\\.?\\s*m|square\\s+met(?:re|er)s?|met(?:re|er)s?|m|%|per\\s?cent|nos)(?![a-z0-9]))?';
  return line
    .replace(new RegExp(`\\{\\s*r[1-9]\\.n\\d{1,2}\\s*\\}${UNIT}`, 'gi'), '')
    .replace(new RegExp(`\\d+(?:[.,]\\d+)?${UNIT}`, 'gi'), (m) => (ok.has(m.trim()) ? m : ''))
    .replace(/\s+([,.:;])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
