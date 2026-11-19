import type { PlanBrief, PlanFinding, PlanScene } from '@tatva/contracts';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  cardText,
  CHECKS_SCREENING_LINE,
  checksView,
  findingStatus,
  INFO_ACT_ON,
  INFO_NOTES,
  NOT_CHECKED_SITE,
  NOT_CHECKED_VASTU,
  overallStatus,
  PLAIN_RULE_WORDS,
  plainRuleWordsTable,
  plainSource,
  SITE_NEXT,
  UNKNOWN_FINDING_TITLE,
} from './checks-view';
import { adviceIn, explanationInputs, NO_EXPLANATION_TEXT, untracedNumbers } from './explain';
import { generatePlans } from './generate';
import { generatePlansV2 } from './generate-v2';
import { applyPlanCommand } from './commands';
import { createBlankPlan } from './model';
import { CORPUS } from './robustness/corpus';
import { PLAN_RULE_CATALOGUE, PLAN_RULE_IDS, planRuleEntry } from './rule-catalogue';
import { validatePlan } from './validate';

/**
 * BF-120: the checks in homeowner words. Every catalogue id has words; the four statuses map as
 * D-BF-1200 says; no rule id, engine word or approval word reaches a card; numbers trace back.
 */

const brief = (patch: Partial<PlanBrief> = {}): PlanBrief => ({
  home: 'independent_house',
  plot_width_mm: 9_000,
  plot_depth_mm: 12_000,
  facing: null,
  bedrooms: 2,
  bathrooms: 2,
  kitchen: 'closed',
  extras: [],
  priorities: [],
  vastu: false,
  budget: 'unknown',
  ...patch,
});

const f = (
  rule_id: string,
  severity: PlanFinding['severity'],
  ids: string[] = [],
): PlanFinding => ({
  rule_id,
  severity,
  basis: 'geometric',
  message: 'x',
  element_ids: ids,
  source: null,
});

/** A kitchen 4,000 by 3,000 mm and a study 3,000 by 3,000 mm. */
const twoRooms = (): PlanScene => {
  let p = createBlankPlan('Our home');
  p = applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_000,
    name: 'Kitchen',
    room_type: 'kitchen',
    source: 'user',
  });
  return applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 4_000,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name: 'Study',
    room_type: 'study',
    source: 'user',
  });
};

/** Real plans: the geometry corpus and generated plans (v1 with Vastu, v2 with three bedrooms). */
function realPlans(): PlanScene[] {
  const out: PlanScene[] = CORPUS.map((fx) => fx.plan);
  const g = generatePlans(brief({ bedrooms: 3, facing: 'east', vastu: true }));
  if (g.ok) out.push(...g.variants.map((v) => v.scene));
  const v2 = generatePlansV2({
    brief: brief({ bedrooms: 3, plot_width_mm: 10_000, plot_depth_mm: 15_000 }),
    site: null,
  });
  if (v2.ok) out.push(...v2.variants.map((v) => v.scene));
  return out;
}

// `06` section 6 engine column, plus the engine's severity and basis words (requirement 6).
const ENGINE_WORDS = [
  /\bwall chain\b/i,
  /\bsegments?\b/i,
  /\bpolygons?\b/i,
  /\btrace[ds]?\b/i,
  /\bsetbacks?\b/i,
  /\bFAR\b/,
  /\bFSI\b/,
  /\bground coverage\b/i,
  /\bprovenance\b/i,
  /\bAI estimate\b/i,
  /\bextracted\b/i,
  /\bsite verified\b/i,
  /\bDXF\b/,
  /\bvalidation\b/i,
  /\borientation\b/i,
  /\bnorth arrow\b/i,
  /\berrors?\b/i,
  /\bwarnings?\b/i,
  /\binfo\b/i,
  /\bbasis\b/i,
  /\bstatus ladder\b/i,
];
const RULE_ID = /\b(?:PL|RM|VR)-[A-Z0-9]+(?:-\d+)?\b/;
// Requirement 8.
const BANNED = [
  /approved/i,
  /approval granted/i,
  /compliant/i,
  /100%/,
  /guaranteed/i,
  /certified/i,
  /legally/i,
  /is legal/i,
];

/** The card text without the quoted source (a citation keeps its own words). */
function textWithoutSource(c: ReturnType<typeof checksView>['cards'][number]): string {
  const entry = planRuleEntry(c.finding.rule_id);
  let t = cardText(c);
  const raw = entry ? (entry.source_from === 'finding' ? c.finding.source : entry.source) : null;
  const src = raw ? plainSource(raw) : null;
  if (src) t = t.split(src.replace(/\.$/, '')).join(' ');
  return t;
}

describe('plain words for every rule (BF-120 requirement 5)', () => {
  it('every catalogue id has a plain title of at most 60 characters and a next step', () => {
    for (const id of PLAN_RULE_IDS) {
      const w = PLAIN_RULE_WORDS[id];
      expect(w, id).toBeDefined();
      expect(w!.plain_title.length, id).toBeLessThanOrEqual(60);
      expect(w!.plain_title.trim(), id).not.toBe('');
      expect(w!.next_step.trim(), id).not.toBe('');
    }
    // No words for an id the catalogue does not hold.
    for (const id of Object.keys(PLAIN_RULE_WORDS))
      expect(PLAN_RULE_CATALOGUE[id], id).toBeDefined();
  });

  it('next steps give no structural, legal or permission advice; site rules send to the authority', () => {
    for (const id of PLAN_RULE_IDS) {
      const w = PLAIN_RULE_WORDS[id]!;
      expect(adviceIn(w.next_step), id).toEqual([]);
      expect(adviceIn(w.plain_title), id).toEqual([]);
      if (id.startsWith('PL-SITE-')) expect(w.next_step, id).toContain(SITE_NEXT);
    }
  });
});

describe('plain words table (docs/plan-rules.md)', () => {
  it('has one row per catalogue id and matches the doc', () => {
    const table = plainRuleWordsTable();
    expect(table.split('\n')).toHaveLength(PLAN_RULE_IDS.length + 2);
    const doc = readFileSync(join(__dirname, '../../../../docs/plan-rules.md'), 'utf8');
    expect(doc).toContain(table);
  });
});

describe('status mapping (D-BF-1200, D-BF-1201)', () => {
  it('error is an important issue, warning needs attention', () => {
    for (const id of PLAN_RULE_IDS) {
      expect(findingStatus({ rule_id: id, severity: 'error' })).toBe('important_issue');
      expect(findingStatus({ rule_id: id, severity: 'warning' })).toBe('needs_attention');
    }
  });

  it('every info rule id is placed: Needs attention or a note in Looks good', () => {
    // The table of every rule id the engine can raise as info, with its place.
    const INFO_TABLE: Record<string, 'needs_attention' | 'looks_good'> = {
      'PL-NORTH-01': 'needs_attention',
      'PL-MEAS-01': 'needs_attention',
      'PL-STAIR-07': 'needs_attention',
      'PL-SITE-01': 'needs_attention',
      'PL-SITE-02': 'needs_attention',
      'PL-SITE-03': 'needs_attention',
      'PL-SITE-04': 'needs_attention',
      'PL-SITE-05': 'needs_attention',
      'PL-ACC-01': 'needs_attention',
      'PL-ACC-02': 'needs_attention',
      'PL-CHECK-ERR': 'needs_attention',
      'PL-GEO-06': 'looks_good',
      'PL-SITE-06': 'looks_good',
      'PL-WET-02': 'looks_good',
      'PL-WET-03': 'looks_good',
      'PL-VASTU-01': 'looks_good',
      'PL-VASTU-02': 'looks_good',
      'PL-VASTU-03': 'looks_good',
      'VR-ROOM-02': 'looks_good',
      'VR-ROOM-05': 'looks_good',
      'VR-ROOM-07': 'looks_good',
      // BF-195: the SD-13 option A rules that can raise a finding are notes too.
      'VR-ENT-01': 'looks_good',
      'VR-ENT-04': 'looks_good',
      'VR-ROOM-01': 'looks_good',
      'VR-ROOM-06': 'looks_good',
      'VR-ROOM-11': 'looks_good',
      'VR-ROOM-15': 'looks_good',
      'VR-STAIR-02': 'looks_good',
      'VR-OPEN-02': 'looks_good',
    };
    for (const [id, place] of Object.entries(INFO_TABLE)) {
      expect(planRuleEntry(id), id).not.toBeNull();
      expect(findingStatus({ rule_id: id, severity: 'info' }), id).toBe(place);
    }
    expect([...INFO_ACT_ON, ...INFO_NOTES].sort()).toEqual(Object.keys(INFO_TABLE).sort());
    for (const id of INFO_ACT_ON) expect(INFO_NOTES.has(id), id).toBe(false);
  });

  it('a new info finding in the engine fails here until it is placed', () => {
    // Snapshot of the `severity: 'info'` lines in the engine; a change means a new info finding.
    const dir = __dirname;
    const count: Record<string, number> = {};
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.ts') && !e.name.endsWith('.test.ts')) {
          const n = (readFileSync(p, 'utf8').match(/severity: 'info'/g) ?? []).length;
          if (n) count[p.slice(dir.length + 1)] = n;
        }
      }
    };
    walk(dir);
    expect(count).toEqual({
      // DS-053 (BF-141): PL-ACC-01, PL-ACC-02 and PL-CHECK-ERR.
      'rules-extended.ts': 3,
      'site-checks.ts': 4,
      'stairs.ts': 1,
      'validate.ts': 5,
      'wet.ts': 3,
    });
  });

  it('every info finding the engine raises on real plans is placed', () => {
    const placed = new Set([...INFO_ACT_ON, ...INFO_NOTES]);
    for (const plan of realPlans())
      for (const x of validatePlan(plan))
        if (x.severity === 'info') expect(placed.has(x.rule_id), x.rule_id).toBe(true);
  });

  it('overall is the worst present: important, attention, not checked, looks good', () => {
    const c = (i: number, a: number, n: number, g: number) => ({
      important_issue: i,
      needs_attention: a,
      not_checked: n,
      looks_good: g,
    });
    expect(overallStatus(c(1, 2, 1, 3))).toBe('important_issue');
    expect(overallStatus(c(0, 2, 1, 3))).toBe('needs_attention');
    expect(overallStatus(c(0, 0, 1, 3))).toBe('not_checked');
    expect(overallStatus(c(0, 0, 0, 3))).toBe('looks_good');
    expect(overallStatus(c(0, 0, 0, 0))).toBe('looks_good');
  });

  it('cards are worst first and counted by status', () => {
    const plan = { ...twoRooms(), site: null };
    const v = checksView(plan, [
      f('PL-WET-02', 'info'),
      f('RM-02', 'warning'),
      f('PL-GEO-04', 'error'),
      f('PL-MEAS-01', 'info'),
    ]);
    expect(v.cards.map((x) => x.status)).toEqual([
      'important_issue',
      'needs_attention',
      'needs_attention',
      'looks_good',
    ]);
    expect(v.cards[3]!.note).toBe(true);
    expect(v.counts).toEqual({
      important_issue: 1,
      needs_attention: 2,
      not_checked: 1,
      looks_good: 1,
    });
    expect(v.overall).toBe('important_issue');
  });
});

describe('not checked items (requirement 3)', () => {
  it('site checks with no site; Vastu asked with no facing and no north', () => {
    const plan: PlanScene = {
      ...twoRooms(),
      site: null,
      facing: null,
      north: null,
      brief: brief({ vastu: true }),
    };
    const v = checksView(plan, validatePlan(plan));
    expect(v.not_checked.map((x) => x.title)).toEqual([
      NOT_CHECKED_SITE.title,
      NOT_CHECKED_VASTU.title,
    ]);
    expect(NOT_CHECKED_VASTU.title).toBe('Where north is is not known, so Vastu was not checked.');
    // With a facing, Vastu is checked; with Vastu off it is not listed.
    expect(checksView({ ...plan, facing: 'east' }, []).not_checked.map((x) => x.key)).toEqual([
      'site',
    ]);
    expect(
      checksView({ ...plan, brief: brief({ vastu: false }) }, []).not_checked.map((x) => x.key),
    ).toEqual(['site']);
  });

  it('BF-121: no site gives the site checks as Not checked once per family, with the rules', () => {
    const plan = { ...twoRooms(), site: null };
    const v = checksView(plan, validatePlan(plan), {
      requirements: { city: 'Pune', city_rule_set_id: null },
    });
    const site = v.not_checked.filter((n) => n.key === 'site' || n.key.startsWith('rule:'));
    expect(site.map((n) => n.key)).toEqual(['site']);
    expect(site[0]!.title).toBe(NOT_CHECKED_SITE.title);
    expect(site[0]!.rule_set).toBe(
      'Rules that will be used: National guidance: Model Building Bye-Laws 2016.',
    );
    const titles = v.not_checked.map((n) => n.title);
    expect(new Set(titles).size).toBe(titles.length);
    expect(v.rule_sets?.map((r) => r.kind)).toEqual(['national', 'state_code']);
  });

  it('a room not closed by walls is not checked, and the rest stays', () => {
    const plan = twoRooms();
    const room = plan.rooms[0]!;
    const v = checksView(plan, [f('PL-GEO-01', 'error', [room.id]), f('RM-02', 'warning')]);
    const item = v.not_checked.find((x) => x.key === `room:${room.id}`)!;
    expect(item.title).toBe('This room could not be checked. Check its walls.');
    expect(item.where).toBe('Kitchen');
    expect(item.element_ids).toEqual([room.id]);
    expect(v.cards).toHaveLength(2);
  });

  it('an empty plan checks nothing and lists nothing', () => {
    const v = checksView(createBlankPlan('Empty'), []);
    expect(v.empty).toBe(true);
    expect(v.cards).toEqual([]);
    expect(v.not_checked).toEqual([]);
  });

  it('only a not checked item: overall is not checked', () => {
    const v = checksView({ ...twoRooms(), site: null }, []);
    expect(v.overall).toBe('not_checked');
  });
});

describe('cards (requirements 4, 6, 7, 8, 14)', () => {
  it('a card carries title, where, why, rule line, verified, next step and the highlight ids', () => {
    const plan = twoRooms();
    const kitchen = plan.rooms.find((r) => r.name === 'Kitchen')!;
    const v = checksView(plan, [
      {
        rule_id: 'RM-02',
        severity: 'warning',
        basis: 'regulation',
        message:
          'Kitchen: about 4.9 m² inside the walls, under 5.5 m². Flag for professional review.',
        element_ids: [kitchen.id],
        source: planRuleEntry('RM-02')!.source,
      },
    ]);
    const c = v.cards[0]!;
    expect(c.title).toBe('The kitchen is smaller than the minimum');
    expect(c.where).toBe('Kitchen');
    expect(c.why).toBe(planRuleEntry('RM-02')!.why_it_matters);
    expect(c.rule_line.startsWith('Kitchen minimum size. Source: ')).toBe(true);
    expect(c.rule_line).toContain('Haryana Building Code');
    expect(c.verified).toBe(true);
    expect(c.next_step).toBe(PLAIN_RULE_WORDS['RM-02']!.next_step);
    expect(c.element_ids).toEqual([kitchen.id]);
    expect(c.level_id).toBeNull();
  });

  it('a multi-floor finding names its floor', () => {
    const plan = twoRooms();
    const level = plan.levels[0]!;
    const two = {
      ...plan,
      levels: [level, { ...level, id: 'lvl-up', name: 'First floor', order: 1 }],
    } as PlanScene;
    const v = checksView(two, [
      { ...f('PL-WIN-01', 'warning', [plan.rooms[0]!.id]), level_id: 'lvl-up' },
    ]);
    expect(v.cards[0]!.where).toBe('Kitchen, First floor');
    expect(v.cards[0]!.level_id).toBe('lvl-up');
  });

  it('an unknown rule id gets a generic card and is logged', () => {
    const log = vi.fn();
    const v = checksView(twoRooms(), [f('PL-NEW-99', 'warning')], { onUnknownRule: log });
    expect(log).toHaveBeenCalledWith('PL-NEW-99');
    expect(v.cards[0]!.title).toBe(UNKNOWN_FINDING_TITLE);
    expect(v.cards[0]!.why).toBe(NO_EXPLANATION_TEXT);
    expect(v.cards[0]!.status).toBe('needs_attention');
  });

  it('every catalogue id as each severity: no rule id, engine word or approval word', () => {
    const plan = twoRooms();
    for (const id of PLAN_RULE_IDS)
      for (const severity of ['error', 'warning', 'info'] as const) {
        const v = checksView(plan, [{ ...f(id, severity, [plan.rooms[0]!.id]), source: 'Src.' }]);
        const c = v.cards[0]!;
        const t = textWithoutSource(c).split('Src').join(' ');
        expect(t, id).not.toMatch(RULE_ID);
        for (const w of ENGINE_WORDS) expect(t, `${id}: ${w}`).not.toMatch(w);
        for (const w of BANNED) expect(cardText(c), `${id}: ${w}`).not.toMatch(w);
      }
  });

  it('real plans: card text has no rule id or engine word, and every number traces back', () => {
    let cards = 0;
    for (const plan of realPlans()) {
      const findings = validatePlan(plan);
      const v = checksView(plan, findings);
      for (const c of v.cards) {
        cards++;
        const t = textWithoutSource(c);
        expect(t, c.finding.rule_id).not.toMatch(RULE_ID);
        for (const w of ENGINE_WORDS) expect(t, `${c.finding.rule_id}: ${w}`).not.toMatch(w);
        for (const w of BANNED) expect(cardText(c)).not.toMatch(w);
        // Numbers only from the finding, the catalogue or the plan (room and floor names).
        const inputs = [
          explanationInputs({
            text: c.finding.message,
            citations: [{ rule_id: c.finding.rule_id }],
            reader: 'rules',
          }),
          c.finding.source ?? '',
          ...plan.rooms.map((r) => r.name),
          ...plan.levels.map((l) => l.name),
        ].join('\n');
        expect(untracedNumbers(cardText(c), inputs), c.finding.rule_id).toEqual([]);
      }
      for (const n of v.not_checked) {
        for (const w of ENGINE_WORDS) expect(cardText(n)).not.toMatch(w);
        expect(untracedNumbers(cardText(n), plan.rooms.map((r) => r.name).join('\n'))).toEqual([]);
      }
    }
    expect(cards).toBeGreaterThan(10);
  });

  it('source lines keep the document and edition, without internal references or rule ids', () => {
    for (const id of PLAN_RULE_IDS) {
      const src = planRuleEntry(id)!.source;
      if (!src) continue;
      const plain = plainSource(src);
      expect(plain, id).not.toMatch(RULE_ID);
      expect(plain, id).not.toMatch(/TATVA-DOCS|D-DS-|DS-0\d\d/);
      expect(plain.length, id).toBeGreaterThan(10);
      expect(untracedNumbers(plain, src), id).toEqual([]);
    }
    expect(plainSource(planRuleEntry('PL-WIN-01')!.source!)).toBe(
      'Haryana Building Code 2017, 1/8 of floor area (verified)',
    );
    expect(plainSource(planRuleEntry('RM-02')!.source!)).toBe(
      'Haryana Building Code 2017 7.4(1), verified',
    );
  });

  it('the word guard: no approval or compliance word in the checks view source', () => {
    const src = readFileSync(join(__dirname, 'checks-view.ts'), 'utf8')
      .split(CHECKS_SCREENING_LINE)
      .join(' ');
    for (const w of BANNED) expect(src, String(w)).not.toMatch(w);
    expect(CHECKS_SCREENING_LINE).toBe('This is a screening check, not a building approval.');
  });
});
