// @vitest-environment jsdom
import type { PlanSite } from '@tatva/contracts';
import {
  allowedFootprint,
  DEFAULT_BRIEF,
  generateHome,
  generatePlansV2,
  nationalRuleSet,
  openSpaceOf,
  provenance,
  rectSite,
  siteScreening,
  VASTU_NO_DIRECTION_TEXT,
  vastuResultWords,
} from '@tatva/design';
import type * as Design from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

// BF-046: one test makes generateHome throw once; every other call is the real engine.
const fail = vi.hoisted(() => ({ next: false }));
vi.mock('@tatva/design', async (importOriginal) => {
  const real = await importOriginal<typeof Design>();
  return {
    ...real,
    generateHome: (...args: Parameters<typeof real.generateHome>) => {
      if (fail.next) {
        fail.next = false;
        throw new Error('boom');
      }
      return real.generateHome(...args);
    },
  };
});
import { coverageLine, OPEN_SPACE_LABEL, OpenSpaceShape, openSpaceWords } from './canvas/OpenSpace';
import { area } from './format';
import {
  BriefWizard,
  CannotFitBlock,
  CHECKED_MORE,
  ENGINE_LABEL,
  GENERATE_FAILED,
  RELAX_SHOWN,
  SCORE_NOTE,
  VASTU_NEEDS_FACING,
  VASTU_NOTE,
  VariantScore,
  VASTU_CONFLICTS_HEADING,
} from './BriefWizard';
import { HONESTY_LABELS } from './honesty';

/** DS-019: the wizard's generator v2 cards (score, reasons, Vastu line, engine label). */

const brief = {
  ...DEFAULT_BRIEF,
  bedrooms: 3,
  bathrooms: 2,
  plot_width_mm: 11_000,
  plot_depth_mm: 14_000,
  extras: ['pooja' as const],
};

function firstVariant(b: typeof brief) {
  const res = generatePlansV2({ brief: b, site: null });
  if (!res.ok) throw new Error(res.reason);
  return res.variants[0]!;
}

describe('generator v2 layout card', () => {
  it('shows the score as text, how it is scored, and up to three reasons', () => {
    const v = firstVariant(brief);
    const html = renderToStaticMarkup(<VariantScore variant={v} vastuAsked={false} />);
    expect(html).toContain(`Score ${v.score} out of 100`);
    expect(html).toContain('How this is scored');
    expect(html).toContain('Tatva assumptions');
    expect(SCORE_NOTE).toMatch(/weights are Tatva assumptions/i);
    const reasons = html.match(/(Good|To weigh): /g) ?? [];
    expect(reasons.length).toBeGreaterThan(0);
    expect(reasons.length).toBeLessThanOrEqual(3);
    expect(html).not.toContain('Vastu');
    expect(html).not.toMatch(/Tatva AI generated/i);
  });

  it('with Vastu on and facing known, a separate line with the list and the preference note', () => {
    const v = firstVariant({ ...brief, vastu: true, facing: 'east' });
    const html = renderToStaticMarkup(<VariantScore variant={v} vastuAsked />);
    // BF-192: the option's own sentence and plan label replace "N of M met".
    expect(v.vastu_summary).toBeTruthy();
    expect(html).toContain(`${v.vastu_summary} ${vastuResultWords(v.vastu!.label!)}.`);
    expect(html).not.toContain('of 3 met');
    expect(html).toContain(VASTU_NOTE);
    expect(html).toContain('Kitchen in the south-east part of the home');
    expect(html).not.toMatch(/100%|compliant|violation|\bmust\b/i);
  });

  it('BF-192: conflicts are listed under their heading with the alternatives and their cost', () => {
    const v = firstVariant({ ...brief, vastu: true, facing: 'east' });
    const conflicted = {
      ...v,
      vastu_conflicts: [
        {
          rule_id: 'VR-ROOM-07',
          wanted: 'Pooja room in the north-east',
          kept: 'it in the east',
          reason_code: 'size_loss' as const,
          reason_text: 'the layouts with it in the north-east gave up more elsewhere',
          text: 'Pooja room in the north-east. We kept it in the east because the layouts with it in the north-east gave up more elsewhere.',
          alternatives: [
            {
              label: 'Move the pooja room to the north-east',
              cost: 'the living room gets 8 sq ft smaller',
            },
          ],
        },
      ],
    };
    const html = renderToStaticMarkup(<VariantScore variant={conflicted} vastuAsked />);
    expect(html).toContain(VASTU_CONFLICTS_HEADING);
    expect(html).toContain('We kept it in the east because');
    expect(html).toContain(
      'Move the pooja room to the north-east: the living room gets 8 sq ft smaller.',
    );
  });

  it('with Vastu on and facing unknown, it says Tatva does not know the direction (BF-191 text)', () => {
    const v = firstVariant({ ...brief, vastu: true, facing: null });
    const html = renderToStaticMarkup(<VariantScore variant={v} vastuAsked />);
    expect(html).toContain(VASTU_NO_DIRECTION_TEXT);
    // Without any summary (an older variant) the wizard still asks for the facing.
    const old = { ...v, vastu_summary: undefined };
    expect(renderToStaticMarkup(<VariantScore variant={old} vastuAsked />)).toContain(
      VASTU_NEEDS_FACING,
    );
  });

  it('labels the engine as rule based, never Tatva AI generated', () => {
    // BF-043: the layout honesty label (BF-020), imported from `honesty.ts`.
    expect(ENGINE_LABEL).toBe(HONESTY_LABELS.layout);
    expect(ENGINE_LABEL).toBe("Made by Tatva's layout rules (not Tatva AI)");
  });
});

describe('brief wizard engine choice', () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    root = null;
  });
  const click = (text: string) => {
    const b = [...host!.querySelectorAll('button')].find((x) => x.textContent === text);
    if (!b) throw new Error(`No button ${text}`);
    act(() => b.click());
  };

  const mount = (props: Partial<Parameters<typeof BriefWizard>[0]> = {}) => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root!.render(<BriefWizard onCancel={() => {}} onDone={() => {}} {...props} />));
    for (let i = 0; i < 5; i++) click('Next'); // DS-044: Describe comes first
    return host;
  };

  it('uses v2 by default with no engine checkbox, and shows scored cards with real stages (BF-046)', () => {
    const h = mount();
    expect(h.querySelector('input[type="checkbox"]')).toBeNull();
    expect(h.textContent).not.toContain('Try the new layout engine');
    click('Generate layouts');
    expect(h.textContent).toContain('Scoring the layout (layout A)');
    expect(h.textContent).toContain(ENGINE_LABEL);
    expect(h.textContent).toMatch(/Score \d+ out of 100/);
    expect(h.textContent).not.toMatch(/\d+%/);
  });

  it('Advanced mode offers "Use the simpler layout engine", which reruns v1, and a link back', () => {
    const h = mount({ mode: 'advanced' });
    click('Generate layouts');
    click('Use the simpler layout engine');
    // v1 through generateHome: the same self-check, no scores.
    expect(h.textContent).not.toMatch(/Score \d+ out of 100/);
    expect(document.activeElement?.textContent).toBe('Your layouts');
    click('Use the standard layout engine');
    expect(h.textContent).toMatch(/Score \d+ out of 100/);
  });

  it('Simple mode shows no engine choice, no engine words and no scores (BF-046)', () => {
    const h = mount({ mode: 'simple' });
    expect(h.querySelector('input[type="checkbox"]')).toBeNull();
    expect(h.textContent).not.toMatch(/engine/i);
    click('Generate layouts');
    expect(h.textContent).not.toMatch(/engine/i);
    expect(h.textContent).not.toMatch(/Score \d+ out of 100/);
    expect(h.textContent).toContain(HONESTY_LABELS.layout);
    expect(h.textContent).not.toContain('Tatva layout engine (rule based, no Tatva AI)');
  });

  it('when generateHome throws, the step says so, keeps the brief and offers Try again', () => {
    const h = mount();
    fail.next = true;
    click('Generate layouts');
    expect(h.textContent).toContain(GENERATE_FAILED);
    click('Try again');
    expect(h.textContent).not.toContain(GENERATE_FAILED);
    expect(h.textContent).toContain(ENGINE_LABEL);
  });
});

describe('plot limits on the layout card (BF-042)', () => {
  const road = {
    edge_index: 0,
    road_width_mm: { value_mm: 9_000, provenance: provenance('user', 9_000) },
  };
  /** 18 m by 24 m (432 m²) on national rules: the BF-040 s06 plot, where coverage is the cap. */
  const site: PlanSite = {
    ...rectSite(18_000, 24_000, 'user'),
    road_edges: [road],
    entrance_edge: 0,
    rule_set: nationalRuleSet({ front: 3_000, rear: 1_500, side: 1_000 }),
  };
  const b = { ...DEFAULT_BRIEF, home: 'independent_house' as const, bedrooms: 3, bathrooms: 2 };

  it('says how much of the plot the layout covers and the limit used, from the engine', () => {
    const res = generatePlansV2({ brief: b, site });
    if (!res.ok) throw new Error(res.reason);
    const scene = res.variants[0]!.scene;
    const s = siteScreening(scene)!;
    const x = ((s.footprint_mm2! / s.plot_area_mm2) * 100).toLocaleString('en-IN', {
      maximumFractionDigits: 0,
    });
    const y = allowedFootprint(site).coverage!.value;
    expect(coverageLine(scene)).toBe(
      `Covers about ${x}% of the plot. The limit used is ${y}% (national guidance). Screening only: confirm with your local authority.`,
    );
    expect(Number(x)).toBeLessThanOrEqual(y);
    expect(coverageLine({ ...scene, site: null })).toBeNull();
  });

  it('draws the open space with its measured area, labelled garden or parking', () => {
    const res = generatePlansV2({ brief: b, site });
    if (!res.ok) throw new Error(res.reason);
    const scene = res.variants[0]!.scene;
    const o = openSpaceOf(scene)!;
    const html = renderToStaticMarkup(
      <svg>
        <OpenSpaceShape plan={scene} units="metric" fontMm={300} />
      </svg>,
    );
    const w = openSpaceWords(o, 'metric');
    expect(w.area).toBe(area(o.area_mm2, 'metric'));
    expect(w.sr).toBe(`Open space, about ${area(o.area_mm2, 'metric')}`);
    expect(html).toContain(OPEN_SPACE_LABEL);
    expect(html).toContain(`aria-label="${w.sr}"`);
    expect(OPEN_SPACE_LABEL).toBe('Open space (garden or parking)');
    // In feet as well, from the same measured area.
    expect(openSpaceWords(o, 'imperial').area).toBe(area(o.area_mm2, 'imperial'));
    // No figure in the words is typed: change the area and every figure changes.
    expect(openSpaceWords({ area_mm2: 12_345_678 }, 'metric').sr).toContain('12.3 m²');
  });

  it('a refusal shows the limit, its source and the changes that would fit', () => {
    const small: PlanSite = {
      ...rectSite(6_100, 12_200, 'user'),
      road_edges: [road],
      entrance_edge: 0,
      rule_set: nationalRuleSet({ front: 1_500, rear: 1_000, side: 0 }),
    };
    const res = generatePlansV2({
      brief: { ...b, bedrooms: 3, bathrooms: 3, extras: ['pooja', 'study'] },
      site: small,
    });
    expect(res.ok).toBe(false);
    if (res.ok || !res.cannot_fit) throw new Error('fixture');
    const html = renderToStaticMarkup(<CannotFitBlock cf={res.cannot_fit} />);
    const pct = res.cannot_fit.limit!.value;
    expect(html).toContain(
      `National guidance allows a house to cover about ${pct}% of a plot this size.`,
    );
    for (const r of res.cannot_fit.relax_suggestions)
      expect(html).toContain(r.label.replace(/&/g, '&amp;'));
    expect(html).not.toMatch(/\b(illegal|approved|compliant)\b/i);
  });
});

describe('the wizard generates through generateHome (BF-043)', () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    root = null;
  });
  const mountWizard = (engine: 'v1' | 'v2') => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() =>
      root!.render(<BriefWizard onCancel={() => {}} onDone={() => {}} defaultEngine={engine} />),
    );
    const click = (text: string) => {
      const b = [...host!.querySelectorAll('button')].find((x) => x.textContent === text);
      if (!b) throw new Error(`No button ${text}`);
      act(() => b.click());
    };
    for (let i = 0; i < 5; i++) click('Next');
    click(engine === 'v2' ? 'Generate layouts' : 'Generate 3 layouts');
    return host;
  };

  it('shows the options generateHome returns, with the layout label and the checked note', () => {
    const h = mountWizard('v2');
    const res = generateHome({ ...DEFAULT_BRIEF }, null, { engine: 'v2' });
    if (!res.ok) throw new Error('fixture');
    for (const o of res.options) expect(h.textContent).toContain(`${o.key}. ${o.title}`);
    expect(h.textContent).toContain(HONESTY_LABELS.layout);
    expect(h.textContent).not.toContain('Tatva layout engine (rule based, no Tatva AI)');
    // The note says layouts were checked, never how many failed.
    if (res.removed.count > 0) expect(h.textContent).toContain(CHECKED_MORE);
    expect(CHECKED_MORE).not.toMatch(/\d/);
  });

  it('a refusal shows the engine reason and up to three changes, with no rule ids', () => {
    // The wizard's own default brief (30 by 40 ft, 2BHK) on v1: every v1 layout has a room under
    // its minimum, so generateHome refuses with the reason and the changes that pass the precheck.
    const h = mountWizard('v1');
    expect(h.textContent).toContain('Every layout Tatva tried left a room below its minimum size.');
    expect(h.textContent).toContain('Use the standard layout engine');
    const items = h.querySelectorAll('[aria-label="Changes that would fit"] li');
    expect(items.length).toBeGreaterThan(0);
    expect(items.length).toBeLessThanOrEqual(RELAX_SHOWN);
    expect(h.textContent).not.toMatch(/\b(RM|PL)-[A-Z0-9]/);
    expect(h.textContent).not.toMatch(/\b(error|warning)s?\b/i);
  });

  it('CannotFitBlock shows at most three relax suggestions', () => {
    const html = renderToStaticMarkup(
      <CannotFitBlock
        cf={{
          cause: 'too_small',
          numbers: { need_mm2: 80_000_000, allowed_mm2: 40_000_000 },
          relax_suggestions: ['a', 'b', 'c', 'd'].map((x) => ({
            kind: 'remove_extra' as const,
            label: `Leave out ${x}.`,
            brief_patch: {},
          })),
        }}
      />,
    );
    expect(html).toContain('Leave out c.');
    expect(html).not.toContain('Leave out d.');
  });
});
