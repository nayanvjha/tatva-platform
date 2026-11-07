import type { BusinessViolation } from './validate';
import { BUSINESS_RULES } from './validate';

/**
 * Professional AI grounding (TB-11, D-TB-102). The three professional capabilities read only the
 * professional's notes and shared board text. J-30 runs `groundProOutput` as the copy step, before the
 * schema and business checks: a sentence or list item that holds a figure not found in the source, a
 * price, a rate, a measurement or contact details is removed, and `flags.figures_removed` says so. The
 * brief's budget section is never written by the model: it is emptied, and the professional types the
 * client's own words (D-TB-114). For the quotation every quantity, rate or amount key is dropped, and a
 * line whose description holds a figure is dropped. The hooks then refuse anything that slipped through.
 * The API stores `params.source_figures` (the figures found in the notes and board text) with the run.
 */

const FIGURE_RE = /\d+(?:[.,]\d+)*/g;

/** Figures in a text, commas removed ("1,24,500" and "124500" are the same figure). */
export function figureTokens(text: string): string[] {
  return (text.match(FIGURE_RE) ?? []).map((t) => t.replace(/,/g, ''));
}

/** Rules that make a sentence unsafe to show as AI text even when its figures came from the notes. */
const UNSAFE_RULES = new Set(['price', 'rate', 'measurement', 'phone', 'email', 'url']);
const UNSAFE = BUSINESS_RULES.filter((r) => UNSAFE_RULES.has(r.rule));

function sourceSet(params?: Record<string, unknown>): Set<string> {
  const list = params?.source_figures;
  return new Set(Array.isArray(list) ? list.map(String) : []);
}

function unsourced(text: string, source: Set<string>): boolean {
  return figureTokens(text).some((t) => !source.has(t));
}

function unsafe(text: string): boolean {
  return UNSAFE.some(({ re }) => re.test(text));
}

/** Keeps the sentences that are safe; `removed` turns true when one goes. */
function cleanText(text: string, source: Set<string>, removed: { v: boolean }): string {
  const parts = text.split(/(?<=[.!?])\s+/);
  const kept = parts.filter((p) => {
    const bad = unsourced(p, source) || unsafe(p);
    if (bad) removed.v = true;
    return !bad;
  });
  return kept.join(' ').trim();
}

function cleanList(list: unknown, source: Set<string>, removed: { v: boolean }): unknown {
  if (!Array.isArray(list)) return list;
  return list.filter((item) => {
    if (typeof item !== 'string') return true;
    const bad = unsourced(item, source) || unsafe(item);
    if (bad) removed.v = true;
    return !bad;
  });
}

function flags(o: Record<string, unknown>, removed: boolean): Record<string, unknown> {
  const f = (o.flags && typeof o.flags === 'object' ? o.flags : {}) as Record<string, unknown>;
  return {
    injection_suspected: f.injection_suspected === true,
    figures_removed: removed,
  };
}

const BRIEF_TEXT_KEYS = ['client', 'home', 'style', 'must_keeps'] as const;
const BRIEF_LIST_KEYS = ['rooms', 'needs', 'open_questions'] as const;

function groundBrief(output: unknown, source: Set<string>): unknown {
  const o = output as Record<string, unknown> | null;
  if (!o || typeof o.sections !== 'object' || !o.sections) return output;
  const s = { ...(o.sections as Record<string, unknown>) };
  const removed = { v: false };
  for (const k of BRIEF_TEXT_KEYS)
    if (typeof s[k] === 'string') s[k] = cleanText(s[k], source, removed);
  for (const k of BRIEF_LIST_KEYS) s[k] = cleanList(s[k], source, removed);
  // D-TB-114: the model never writes the budget; a figure it tried to write counts as removed.
  if (typeof s.budget_as_stated === 'string' && /\d/.test(s.budget_as_stated)) removed.v = true;
  s.budget_as_stated = '';
  return { ...o, sections: s, flags: flags(o, removed.v) };
}

const LINE_KEYS = new Set(['description', 'unit']);

function groundQuotation(output: unknown): unknown {
  const o = output as Record<string, unknown> | null;
  if (!o || !Array.isArray(o.groups)) return output;
  const removed = { v: false };
  const groups = (o.groups as unknown[]).map((g) => {
    if (!g || typeof g !== 'object') return g;
    const group = g as Record<string, unknown>;
    const lines = Array.isArray(group.lines)
      ? (group.lines as unknown[])
          .map((l) => {
            if (!l || typeof l !== 'object') return l;
            const line = l as Record<string, unknown>;
            const keys = Object.keys(line);
            if (keys.some((k) => !LINE_KEYS.has(k))) removed.v = true;
            return { description: line.description, unit: line.unit };
          })
          .filter((l) => {
            const d = (l as { description?: unknown })?.description;
            // A figure in a line description is never kept, sourced or not: quantities are the professional's.
            const bad = typeof d === 'string' && (/\d/.test(d) || unsafe(d));
            if (bad) removed.v = true;
            return !bad;
          })
      : group.lines;
    return { name: group.name, lines };
  });
  const kept = groups.filter(
    (g) =>
      !Array.isArray((g as { lines?: unknown }).lines) ||
      (g as { lines: unknown[] }).lines.length > 0,
  );
  if (kept.length !== groups.length) removed.v = true;
  let title = o.title;
  if (typeof title === 'string' && (/\d/.test(title) || unsafe(title))) {
    removed.v = true;
    title = 'Quotation';
  }
  return { title, groups: kept, flags: flags(o, removed.v) };
}

function groundUpdate(output: unknown, source: Set<string>): unknown {
  const o = output as Record<string, unknown> | null;
  if (!o || typeof o.text !== 'string') return output;
  const removed = { v: false };
  const paragraphs = o.text.split(/\n+/).map((p) => cleanText(p, source, removed));
  return { ...o, text: paragraphs.filter(Boolean).join('\n\n'), flags: flags(o, removed.v) };
}

/** The copy step for the three capabilities (J-30 `OUTPUT_COPIES`). Returns a new object. */
export function groundProOutput(
  capability: 'pro_brief' | 'boq_draft' | 'client_update',
  output: unknown,
  params: Record<string, unknown>,
): unknown {
  const source = sourceSet(params);
  if (capability === 'pro_brief') return groundBrief(output, source);
  if (capability === 'boq_draft') return groundQuotation(output);
  return groundUpdate(output, source);
}

function strings(value: unknown, path: string, out: { path: string; text: string }[]) {
  if (typeof value === 'string') out.push({ path, text: value });
  else if (Array.isArray(value)) value.forEach((v, i) => strings(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>))
      strings(v, `${path}.${k}`, out);
  }
  return out;
}

/** Brief and update hook: no unsourced figure anywhere, and the brief's budget is empty (D-TB-114). */
export function proTextIssues(
  output: unknown,
  params?: Record<string, unknown>,
): BusinessViolation[] {
  const source = sourceSet(params);
  const issues = strings(output, '$', [])
    .filter(({ text }) => unsourced(text, source))
    .map(({ path }) => ({ path, rule: 'unsourced_figure' }));
  const budget = (output as { sections?: { budget_as_stated?: unknown } } | null)?.sections
    ?.budget_as_stated;
  if (budget !== undefined && budget !== '')
    issues.push({ path: '$.sections.budget_as_stated', rule: 'budget' });
  return issues;
}

/** Quotation hook: no digit in any string, and no line key beyond description and unit. */
export function quotationIssues(output: unknown): BusinessViolation[] {
  const issues = strings(output, '$', [])
    .filter(({ text }) => /\d/.test(text))
    .map(({ path }) => ({ path, rule: 'figure' }));
  const groups = (output as { groups?: unknown } | null)?.groups;
  if (Array.isArray(groups))
    groups.forEach((g, gi) => {
      const lines = (g as { lines?: unknown })?.lines;
      if (Array.isArray(lines))
        lines.forEach((l, li) => {
          for (const k of Object.keys((l as object) ?? {}))
            if (!LINE_KEYS.has(k))
              issues.push({ path: `$.groups[${gi}].lines[${li}].${k}`, rule: 'figure_field' });
        });
    });
  return issues;
}
