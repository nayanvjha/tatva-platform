import { generationVastuMode } from './vastu/mode';
import {
  PLAN_ADVICE_PHRASES,
  PLAN_EXPLANATION_MAX_CITATIONS,
  PLAN_EXPLANATION_MAX_TEXT,
  PLAN_SOURCE_WORDS_PATTERN,
  type PlanBrief,
  type PlanExplanation,
  type PlanExplanationOutput,
  type PlanFinding,
  type PlanScene,
} from '@tatva/contracts';
import { phraseGuard } from '../guard';
import { analysePlan } from './analyse';
import { roomSize, type SimpleUnits } from './display-units';
import { LOCK_ZONE_WORDS, roomZone } from './refs';
import { roomNeighbours } from './room-ops';
import { planRuleEntry } from './rule-catalogue';
import { validatePlan } from './validate';

/**
 * DS-046 template explainer (sub-tasks 3, 5, 6 and 10; D-DS-271). Pure: an explanation is built
 * from the rule catalogue entry, the finding's own message and numbers, and the names of the
 * elements it points at. It works with every AI switch off, in the browser and on the server.
 * `checkModelExplanation` is the guard a model's rewording must pass before it is shown: cite only
 * the ids it was given, use no number and name no code or clause that its inputs do not hold, and
 * give no structural, legal, approval or compliance advice. Anything else falls back to the
 * template.
 */

/** Shown when a finding's rule id has no catalogue entry (the coverage test should prevent it). */
export const NO_EXPLANATION_TEXT = 'Tatva has no explanation for this check yet.';
/** The assistant's answer to a "why" question that names nothing with a check on it. */
export const WHY_NOT_FOUND_REPLY = 'I can explain the checks listed on this plan.';
/** The note every explanation panel shows. */
export const EXPLAIN_ADVICE_NOTE =
  "This explains Tatva's checks. It is not structural, legal or approval advice.";

/** Most characters of one element name inside an explanation. */
const NAME_MAX = 60;

const clean = (s: string) =>
  [...s.replace(/\s+/g, ' ')]
    .filter((ch) => ch.charCodeAt(0) >= 32)
    .join('')
    .trim()
    .slice(0, NAME_MAX);

const sentence = (s: string) => {
  const t = s.trim();
  return !t ? '' : /[.!?]$/.test(t) ? t : `${t}.`;
};

/** Lower-cases the first letter to follow a colon, keeping names ("Tatva", "Vastu", "FAR"). */
const lowerFirst = (s: string) =>
  !s || /^(?:Tatva|Vastu|FAR|[A-Z]{2,})\b/.test(s) ? s : s[0]!.toLowerCase() + s.slice(1);

/** Element id to display name for rooms and levels (other parts have no name). */
export function planElementNames(
  plan: Pick<PlanScene, 'rooms' | 'levels'>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of plan.rooms) out[r.id] = clean(r.name);
  for (const l of plan.levels) out[l.id] = clean(l.name);
  return out;
}

/** Join sentences in order, keeping the first whole and adding the rest only while they fit. */
function fit(first: string, rest: string[]): string {
  let text = sentence(first);
  if (text.length > PLAN_EXPLANATION_MAX_TEXT) {
    const cut = text.slice(0, PLAN_EXPLANATION_MAX_TEXT);
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '));
    text = end > 40 ? `${cut.slice(0, end)}.` : `${cut.slice(0, cut.lastIndexOf(' ')).trimEnd()}.`;
    return text;
  }
  for (const r of rest.map(sentence).filter(Boolean)) {
    if (text.length + 1 + r.length > PLAN_EXPLANATION_MAX_TEXT) continue;
    text = `${text} ${r}`;
  }
  return text;
}

/**
 * Why a check raised this finding. `names` maps element ids to names (pass the plan, or a map);
 * names already in the message are not repeated. Cites the finding's own rule id only.
 */
export function explainFinding(
  finding: PlanFinding,
  names?: Pick<PlanScene, 'rooms' | 'levels'> | Readonly<Record<string, string>> | null,
): PlanExplanation {
  const entry = planRuleEntry(finding.rule_id);
  if (!entry) return { text: NO_EXPLANATION_TEXT, citations: [], reader: 'rules' };
  const map: Readonly<Record<string, string>> =
    names && 'rooms' in names && Array.isArray(names.rooms)
      ? planElementNames(names as Pick<PlanScene, 'rooms' | 'levels'>)
      : ((names ?? {}) as Readonly<Record<string, string>>);
  const named = [
    ...new Set(
      finding.element_ids
        .map((id) => map[id])
        .filter((n): n is string => Boolean(n))
        .map(clean),
    ),
  ].filter((n) => !finding.message.includes(n));
  const rest = [
    named.length ? `It is about ${named.slice(0, 4).join(', ')}` : '',
    `What this check looks at: ${lowerFirst(entry.what_it_checks)}`,
    `Why Tatva checks it: ${lowerFirst(entry.why_it_matters)}`,
  ];
  return { text: fit(finding.message, rest), citations: [{ rule_id: entry.id }], reader: 'rules' };
}

/** A generated layout as the explainer reads it (v1 has a description; v2 has reasons). */
export interface ExplainableVariant {
  key: string;
  title: string;
  description?: string | null;
  reasons?: readonly { tone: 'good' | 'bad' | 'info'; text: string }[] | null;
  findings: readonly PlanFinding[];
}

const FACING_WORD = { north: 'north', east: 'east', south: 'south', west: 'west' } as const;

/** The layout's finding rule ids that the catalogue holds, most severe first, without repeats. */
function variantRuleIds(findings: readonly PlanFinding[]): string[] {
  const rank = { error: 0, warning: 1, info: 2 } as const;
  return [
    ...new Set(
      [...findings]
        .sort((a, b) => rank[a.severity] - rank[b.severity])
        .map((f) => f.rule_id)
        .filter((id) => planRuleEntry(id) !== null),
    ),
  ];
}

/**
 * BF-192: which Vastu mode generation used and whether it shaped the layout, with the honesty
 * label "From Tatva's rule table". Empty with no brief (as before).
 */
export function vastuModeLine(
  brief: Pick<PlanBrief, 'vastu' | 'vastu_mode'> | null,
  hasFacing: boolean,
): string {
  if (!brief) return '';
  const mode = generationVastuMode(brief);
  if (mode === 'off') return '';
  if (!hasFacing) return 'Vastu is on, but without a facing it did not shape the layout';
  return mode === 'follow'
    ? "Vastu was followed: your preferences helped decide where rooms went (from Tatva's rule table)"
    : "Vastu was considered where practical: it nudged the layout a little (from Tatva's rule table)";
}

/**
 * Why a generated layout looks the way it does, from the generator's own stated reasons: its title
 * and description (v1) or its score reasons (v2), the facing only when the brief sets one, and the
 * checks the layout raised. Cites `PL-GEN-ROOMS`, `PL-GEN-SCORE` when it has score reasons, and its
 * own finding ids.
 */
export function explainVariant(
  variant: ExplainableVariant,
  brief: Pick<PlanBrief, 'facing' | 'vastu' | 'vastu_mode'> | null,
): PlanExplanation {
  const good = (variant.reasons ?? []).filter((r) => r.tone === 'good').slice(0, 3);
  const bad = (variant.reasons ?? []).filter((r) => r.tone === 'bad').slice(0, 2);
  const ids = variantRuleIds(variant.findings);
  const n = variant.findings.length;
  const facing = brief?.facing ? FACING_WORD[brief.facing] : null;
  const first = `${clean(variant.title)}. ${variant.description ? sentence(variant.description) : ''}`;
  const rest = [
    good.length ? `What works: ${good.map((r) => lowerFirst(r.text)).join('; ')}` : '',
    bad.length ? `To look at: ${bad.map((r) => lowerFirst(r.text)).join('; ')}` : '',
    facing
      ? `The entrance side faces ${facing}, as set in your brief`
      : 'No facing was set, so the layout assumes no direction',
    vastuModeLine(brief, facing !== null),
    n === 0
      ? 'The checks flag nothing on this layout'
      : `The checks flag ${n} item${n === 1 ? '' : 's'} on this layout (${ids.slice(0, 4).join(', ')})`,
    "Room sizes start from Tatva's room table, an assumption, not a code value",
  ];
  const citations = [
    'PL-GEN-ROOMS',
    ...((variant.reasons ?? []).length ? ['PL-GEN-SCORE'] : []),
    ...ids,
  ]
    .slice(0, PLAN_EXPLANATION_MAX_CITATIONS)
    .map((rule_id) => ({ rule_id }));
  return { text: fit(first, rest), citations, reader: 'rules' };
}

// ---------------------------------------------------------------------------------------------
// The model path's guard (sub-tasks 5 and 6).

/** What a model's explanation may draw on: the template, the finding and the catalogue entries. */
export function explanationInputs(
  template: PlanExplanation,
  extra: readonly (string | null | undefined)[] = [],
): string {
  const entries = template.citations
    .map((c) => planRuleEntry(c.rule_id))
    .filter((e): e is NonNullable<typeof e> => e !== null)
    .map((e) => [e.id, e.title, e.what_it_checks, e.why_it_matters, e.source ?? ''].join(' '));
  return [template.text, ...entries, ...extra.filter(Boolean)].join('\n');
}

// A number standing alone: not part of a rule id ("RM-02") or a word ("3BHK" reads as 3).
const NUMBER_RE = /(?<![A-Za-z0-9-])\d[\d,]*(?:\.\d+)?/g;
const numberValues = (text: string) =>
  [...text.matchAll(NUMBER_RE)].map((m) => ({ raw: m[0], value: Number(m[0].replace(/,/g, '')) }));

/** Numbers in `text` that its inputs do not hold (by value: "1,000" equals "1000"). */
export function untracedNumbers(text: string, inputs: string): string[] {
  const allowed = new Set(numberValues(inputs).map((n) => n.value));
  return numberValues(text)
    .filter((n) => !allowed.has(n.value))
    .map((n) => n.raw);
}

const ADVICE = PLAN_ADVICE_PHRASES.map((p) => ({
  phrase: p.phrase,
  re: new RegExp(p.pattern, 'i'),
}));

/** Advice phrases in a text: the Studio list plus the assistant phrase guard (G6). */
export function adviceIn(text: string): string[] {
  const g = phraseGuard(text);
  return [
    ...new Set([
      ...ADVICE.filter((a) => a.re.test(text)).map((a) => a.phrase),
      ...(g.ok ? [] : g.phrases),
    ]),
  ];
}

const SOURCE_WORDS = new RegExp(PLAN_SOURCE_WORDS_PATTERN, 'gi');
const norm = (s: string) => s.toLowerCase().replace(/[\s-]+/g, ' ');

/** Code, clause or law words in a text that its inputs do not hold. */
export function inventedSourceWords(text: string, inputs: string): string[] {
  const have = norm(inputs);
  return [...new Set([...text.matchAll(SOURCE_WORDS)].map((m) => m[0]))].filter(
    (w) => !have.includes(norm(w)),
  );
}

export type ExplainRefusal =
  'empty' | 'unknown_rule' | 'advice' | 'invented_source' | 'unsourced_number';

export type ModelExplanationCheck =
  | { ok: true; explanation: PlanExplanation }
  | { ok: false; refusal: ExplainRefusal; detail: string[] };

/**
 * A model's `PlanExplanationOutput` turned into one explanation, or refused. In order: no
 * explanation; a rule id not in `allowedIds`; an advice phrase; a code or clause word its inputs do
 * not hold; a number its inputs do not hold. The text is the explanations joined, kept to 600
 * characters; the citations are the ids it used, in the order given.
 */
export function checkModelExplanation(
  output: PlanExplanationOutput,
  allowedIds: readonly string[],
  inputs: string,
): ModelExplanationCheck {
  const list = output.explanations;
  if (!list.length) return { ok: false, refusal: 'empty', detail: [] };
  const foreign = list.map((e) => e.rule_id).filter((id) => !allowedIds.includes(id));
  if (foreign.length) return { ok: false, refusal: 'unknown_rule', detail: [...new Set(foreign)] };
  const text = list.map((e) => sentence(e.text)).join(' ');
  const advice = adviceIn(text);
  if (advice.length) return { ok: false, refusal: 'advice', detail: advice };
  const invented = inventedSourceWords(text, inputs);
  if (invented.length) return { ok: false, refusal: 'invented_source', detail: invented };
  const numbers = untracedNumbers(text, inputs);
  if (numbers.length) return { ok: false, refusal: 'unsourced_number', detail: numbers };
  return {
    ok: true,
    explanation: {
      text: fit(text, []),
      citations: [...new Set(list.map((e) => e.rule_id))]
        .slice(0, PLAN_EXPLANATION_MAX_CITATIONS)
        .map((rule_id) => ({ rule_id })),
      reader: 'model',
    },
  };
}

// ---------------------------------------------------------------------------------------------
// "Why" questions typed in the assistant panel (sub-task 10).

const WHY_RE = /\b(?:why|kyon|kyun|kyu)\b|क्यों/i;

/** True when the text asks "why". */
export function isWhyQuestion(text: string): boolean {
  return WHY_RE.test(text);
}

/**
 * The finding a "why" question is about: the first room the text names (by its name, or by its
 * type word, "kitchen") that has a finding, most severe first. Null when the text is not a "why"
 * question; `{ finding: null }` when it names no room with a check on it.
 */
export function findingForWhyQuestion(
  text: string,
  plan: Pick<PlanScene, 'rooms'>,
  findings: readonly PlanFinding[],
): { finding: PlanFinding | null } | null {
  if (!isWhyQuestion(text)) return null;
  const t = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  const has = (w: string) => w.trim() !== '' && t.includes(` ${w.toLowerCase().trim()} `);
  const rank = { error: 0, warning: 1, info: 2 } as const;
  const byName = plan.rooms.filter((r) => has(r.name.replace(/[^\p{L}\p{N}]+/gu, ' ')));
  const byType = plan.rooms.filter((r) => has(r.type.replace(/_/g, ' ')));
  for (const room of [...byName, ...byType]) {
    const hit = findings
      .filter((f) => f.element_ids.includes(room.id))
      .sort((a, b) => rank[a.severity] - rank[b.severity])[0];
    if (hit) return { finding: hit };
  }
  return { finding: null };
}

// ---------------------------------------------------------------------------------------------
// BF-061: "Explain this room" (the selected-thing card).

/** The honesty label on a room explanation (spec `07` section 6; copy deck `label.rule_table`). */
export const ROOM_EXPLAIN_LABEL = "From Tatva's rule table";

/** Most finding lines in one room explanation. */
const ROOM_EXPLAIN_MAX_FINDINGS = 5;

export interface RoomExplanation {
  /** One line each: name and size, direction, neighbours, then one per finding on the room. */
  lines: string[];
  /** The lines joined. */
  text: string;
  /** The rule ids of the findings explained. */
  citations: { rule_id: string }[];
  label: typeof ROOM_EXPLAIN_LABEL;
  /** The engine facts the text was made from (what the guards check it against). */
  inputs: string;
}

const listWords = (names: readonly string[]) =>
  names.length <= 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/**
 * BF-061 (D-BF-0610): a short explanation of one room made only from engine facts: its name, its
 * size in the person's units (the outline's width by depth, as the plan's room labels show it),
 * its compass zone when the plan's facing is known (else "Direction not known"), the rooms it
 * shares a wall with, and one line per finding on the room from `explainFinding`. No model is
 * asked. Every line is checked with `untracedNumbers` and `inventedSourceWords` against the facts
 * it was made from; a line that fails is left out. Null when the room is not on the plan.
 */
export function explainRoom(
  plan: PlanScene,
  roomId: string,
  units: SimpleUnits,
  findings: readonly PlanFinding[] = validatePlan(plan),
): RoomExplanation | null {
  const room = plan.rooms.find((r) => r.id === roomId);
  if (!room) return null;
  const an = analysePlan(plan, room.level_id);
  const g = an.rooms.find((r) => r.room.id === roomId);
  const name = clean(room.name);
  const facts: string[] = [name];
  const lines: string[] = [];
  if (g?.polygon) {
    const xs = g.polygon.map((p) => p.x);
    const ys = g.polygon.map((p) => p.y);
    const size = roomSize(
      Math.max(...xs) - Math.min(...xs),
      Math.max(...ys) - Math.min(...ys),
      units,
    );
    facts.push(size);
    lines.push(`${name} measures ${size}.`);
  } else {
    lines.push(`${name} is not closed by walls, so its size is not known.`);
  }
  const zone = roomZone(plan, roomId, an);
  if (zone === 'unknown') lines.push('Direction not known: the plan has no facing set.');
  else {
    facts.push(LOCK_ZONE_WORDS[zone]);
    lines.push(`It is in the ${LOCK_ZONE_WORDS[zone]} part of the home.`);
  }
  const next = roomNeighbours(an, roomId)
    .map((n) => plan.rooms.find((r) => r.id === n.id))
    .filter((r): r is NonNullable<typeof r> => Boolean(r))
    .map((r) => clean(r.name));
  facts.push(...next);
  lines.push(
    next.length
      ? `It shares a wall with ${listWords(next.slice(0, 6))}.`
      : 'It shares no wall with another room.',
  );
  const own = findings
    .filter((f) => f.element_ids.includes(roomId))
    .slice(0, ROOM_EXPLAIN_MAX_FINDINGS);
  const citations: { rule_id: string }[] = [];
  const findingLines: { text: string; inputs: string }[] = [];
  for (const f of own) {
    const e = explainFinding(f, plan);
    findingLines.push({ text: e.text, inputs: explanationInputs(e, [f.message]) });
    for (const c of e.citations)
      if (!citations.some((x) => x.rule_id === c.rule_id)) citations.push(c);
  }
  if (!own.length) lines.push('The checks flag nothing on this room.');
  const base = facts.join('\n');
  // The guards: a line keeps only numbers and source words its own facts hold.
  const ok = (text: string, inputs: string) =>
    untracedNumbers(text, inputs).length === 0 && inventedSourceWords(text, inputs).length === 0;
  const kept = lines.filter((l) => ok(l, base));
  for (const f of findingLines) if (ok(f.text, `${base}\n${f.inputs}`)) kept.push(f.text);
  const inputs = [base, ...findingLines.map((f) => f.inputs)].join('\n');
  return {
    lines: kept,
    text: kept.join(' '),
    citations: citations.slice(0, PLAN_EXPLANATION_MAX_CITATIONS),
    label: ROOM_EXPLAIN_LABEL,
    inputs,
  };
}
