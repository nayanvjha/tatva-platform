import type { HomeRequirements, PlanScene } from '@tatva/contracts';
import {
  analysePlan,
  basisBadge,
  CHECK_STATUS_WORDS,
  CHECKS_SCREENING_LINE,
  checksView,
  levelsByElevation,
  northBearingWords,
  optionFacts,
  planRuleEntry,
  resolveNorth,
  roomSize,
  type SimpleUnits,
  validatePlan,
  VASTU_VIEW_COPY,
  vastuSectionView,
  vastuTraditionName,
  type VastuEngineVersion,
} from '@tatva/design';
import { roomSize as roomSizeLines } from '../a11y/names';
import { understandingLines } from '../conversation/understanding';
import { SUMMARY_COPY as S } from './copy';

/**
 * BF-160 item 5: the summary in the pack, as data. The PDF writer only lays this out, so every
 * word is tested here without a PDF. Pure: no DOM and no clock (the date is passed in). Every
 * line comes from the person's own words (BF-030 requirements with their badge), the engine's
 * measurements, BF-120's checks in plain words with the rule table's source and basis badge, and
 * BF-193's Vastu view. Nothing is invented: an unknown value says "Not known yet". The budget
 * line is left out and no cost appears (SD-12, D-BF-1604).
 */

export interface SummaryLine {
  text: string;
  /** Smaller text under the line (a badge, a source, a status). */
  note?: string;
}

export interface SummarySection {
  heading: string;
  lines: SummaryLine[];
}

export interface PackSummary {
  /** The plan name, then "Home plan summary", the date and "Made with Tatva Plan Studio". */
  title: string;
  kicker: string;
  date: string;
  made_with: string;
  sections: SummarySection[];
}

export interface ChosenDesign {
  /** "Design B". */
  name: string;
  /** BF-050's one-line strength ("Biggest living room: 14 ft x 16 ft"). */
  strength: string;
}

export interface SummaryInput {
  plan: PlanScene;
  requirements: HomeRequirements | null;
  /** The person's units (SD-29 DECIDED as A: their words, feet and inches by default). */
  units: SimpleUnits;
  /** "16 November 2026". */
  date: string;
  chosen?: ChosenDesign | null;
  /** BF-191: the Vastu engine the editor checks with (v1 when absent). */
  vastuEngine?: VastuEngineVersion;
  /** "2026-11-16", for the rule books in use (BF-121). */
  today?: string;
}

/** "16 November 2026" (the date in words, as on the drawing sheets). */
export function packDate(d: Date): string {
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** "2026-11-16" in local time, for the file name. */
export function packDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const BADGE: Record<'said' | 'assumed' | 'unknown', string> = {
  said: 'You said',
  assumed: 'Tatva assumed',
  unknown: S.not_known,
};

function askedSection(req: HomeRequirements | null): SummarySection {
  if (!req) return { heading: S.asked, lines: [{ text: S.asked_none }] };
  const lines = understandingLines(req)
    // D-BF-1604: no budget line in the pack (SD-12: nothing about money yet).
    .filter((l) => l.field !== 'budget')
    .map((l) => ({
      text: l.text,
      note: l.badge === 'said' && l.quote ? `${BADGE.said}: "${l.quote}"` : BADGE[l.badge],
    }));
  return { heading: S.asked, lines };
}

/** Joins parts as sentences: "Needs attention. Source: ... Building code, verified." */
export function sentences(...parts: (string | null | undefined)[]): string {
  return parts
    .map((p) => (p ?? '').trim().replace(/\.+$/, ''))
    .filter(Boolean)
    .map((p) => `${p}.`)
    .join(' ');
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function designSection(plan: PlanScene, units: SimpleUnits, chosen: ChosenDesign | null) {
  const facts = optionFacts(
    { key: '', title: plan.name, scene: plan, soft_findings: [], vastu: null },
    units === 'metric' ? 'metric' : 'imperial',
  );
  const lines: SummaryLine[] = chosen
    ? [{ text: `${chosen.name}: ${chosen.strength}`, note: S.design_from_options }]
    : [{ text: S.design_own }];
  lines.push(
    { text: `Floors: ${plural(Math.max(1, plan.levels.length), 'floor', 'floors')}` },
    { text: `Bedrooms: ${facts.bedrooms_text}` },
    { text: `Bathrooms: ${facts.bathrooms_text}` },
    { text: `Built-up area: ${facts.built_up ?? S.not_known}` },
  );
  if (facts.kitchen) lines.push({ text: `Kitchen: ${facts.kitchen}` });
  return { heading: S.design, lines };
}

function areaText(mm2: number, units: SimpleUnits): string {
  return units === 'metric'
    ? `${(mm2 / 1_000_000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} m²`
    : `${Math.round(mm2 / 92_903.04).toLocaleString('en-IN')} sq ft`;
}

function roomsSection(plan: PlanScene, units: SimpleUnits): SummarySection {
  const lines: SummaryLine[] = [];
  for (const level of levelsByElevation(plan)) {
    const an = analysePlan(plan, level.id);
    for (const g of an.rooms) {
      const where = `, ${level.name}`;
      const size = roomSizeLines(an, g.room.id);
      if (!g.polygon || !size) {
        lines.push({ text: `${g.room.name}${where}`, note: S.room_open });
        continue;
      }
      const face = g.face === null ? null : an.faces[g.face];
      const estimated = (face?.ring_walls ?? []).some((id) => {
        const w = plan.walls.find((x) => x.id === id);
        // Tatva's own guesses only (the generator or the plan reader), not the person's sizes.
        return w ? w.length.source === 'ai_estimate' || w.length.source === 'extracted' : false;
      });
      lines.push({
        text: `${g.room.name}${where}: ${size.overall ? 'overall ' : ''}${roomSize(size.width_mm, size.depth_mm, units)}, ${areaText(g.net_area_mm2, units)}`,
        note: estimated ? S.room_guess : undefined,
      });
    }
  }
  return { heading: S.rooms, lines: lines.length ? lines : [{ text: S.rooms_none }] };
}

function checksSection(input: SummaryInput): SummarySection {
  const { plan, requirements } = input;
  const findings = validatePlan(plan, undefined, { vastuEngine: input.vastuEngine });
  const view = checksView(plan, findings, {
    requirements,
    today: input.today,
    separateVastu: true,
  });
  const lines: SummaryLine[] = [];
  if (view.empty) lines.push({ text: S.checks_empty });
  for (const c of view.cards) {
    const entry = planRuleEntry(c.finding.rule_id);
    const badge = entry ? basisBadge(entry, c.finding) : null;
    lines.push({
      text: `${c.title}${c.where ? ` (${c.where})` : ''}`,
      note: sentences(CHECK_STATUS_WORDS[c.status], c.rule_line, badge),
    });
  }
  for (const n of view.not_checked) {
    lines.push({
      text: `${n.title}${n.where ? ` (${n.where})` : ''}`,
      note: sentences(CHECK_STATUS_WORDS.not_checked, n.why, n.rule_set),
    });
  }
  lines.push({ text: CHECKS_SCREENING_LINE });
  return { heading: S.checks, lines };
}

function vastuSection(plan: PlanScene, req: HomeRequirements | null): SummarySection {
  const lines: SummaryLine[] = [];
  const facing = req?.facing ?? null;
  const north = resolveNorth(plan, { north: req?.north ?? null, facing });
  lines.push({
    text: north ? `North: ${northBearingWords(north.bearing_deg)}` : S.north_unknown,
    note: north?.assumed ? VASTU_VIEW_COPY.assumed_north : undefined,
  });
  const v = vastuSectionView(plan, { requirements: req });
  if (v.state === 'not_chosen') lines.push({ text: S.vastu_not_asked });
  else if (v.state === 'off') lines.push({ text: v.line ?? S.vastu_not_asked });
  else if (v.state === 'error') lines.push({ text: S.vastu_error });
  else {
    lines.push({
      text: VASTU_VIEW_COPY.tradition.replace('{name}', vastuTraditionName('default')),
    });
    if (v.no_direction) lines.push({ text: VASTU_VIEW_COPY.not_evaluated });
    else if (v.label) lines.push({ text: `Result: ${v.label_words ?? v.label}` });
    for (const c of v.cards)
      lines.push({
        text: `${c.title}: ${c.status_word}`,
        note: sentences(c.found, ...c.sources),
      });
    for (const c of v.not_evaluated)
      lines.push({ text: `${c.title}: ${c.status_word}`, note: c.found || undefined });
  }
  lines.push({ text: VASTU_VIEW_COPY.disclaimer });
  // EC-015: the fixed line ends the Vastu section of the summary too.
  lines.push({ text: VASTU_VIEW_COPY.guidance });
  return { heading: S.vastu, lines };
}

export function packSummary(input: SummaryInput): PackSummary {
  const { plan, requirements, units } = input;
  return {
    title: plan.name,
    kicker: S.kicker,
    date: input.date,
    made_with: S.made_with,
    sections: [
      askedSection(requirements),
      designSection(plan, units, input.chosen ?? null),
      roomsSection(plan, units),
      checksSection(input),
      vastuSection(plan, requirements),
      { heading: S.architect, lines: [{ text: S.architect_line }, { text: S.concept }] },
    ],
  };
}

/** Every word of the summary, in order (for the word guards and the read-me). */
export function summaryText(s: PackSummary): string {
  return [
    s.title,
    s.kicker,
    s.date,
    s.made_with,
    ...s.sections.flatMap((x) => [x.heading, ...x.lines.flatMap((l) => [l.text, l.note ?? ''])]),
  ]
    .filter(Boolean)
    .join('\n');
}
