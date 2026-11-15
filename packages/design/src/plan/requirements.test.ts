import { HomeRequirements, type PlanBrief, RequirementPatch } from '@tatva/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { defaultFloorProgramme } from './generate-v2/floors';
import { DEFAULT_BRIEF } from './language';
import {
  applyRequirementPatch,
  briefFromRequirements,
  emptyRequirements,
  requirementsFromBrief,
} from './requirements';
import { fcOptions, planBriefArb } from './robustness/arbitraries';

/** BF-030 (D-BF-0300 to D-BF-0309): HomeRequirements to PlanBrief and back. */

const withPlot = (over: Partial<HomeRequirements> = {}): HomeRequirements => ({
  ...emptyRequirements(),
  plot: { width_mm: 9_000, depth_mm: 12_000 },
  ...over,
});

describe('emptyRequirements', () => {
  it('is valid, says nothing and uses the defaults', () => {
    const r = emptyRequirements();
    expect(HomeRequirements.safeParse(r).success).toBe(true);
    expect(r.sources).toEqual({});
    expect(r.vastu_mode).toBe('unknown');
    expect(r.units).toBe('imperial');
    expect(r.budget).toBe('unknown');
  });
});

describe('round trip', () => {
  it('briefFromRequirements(requirementsFromBrief(b)).brief deep-equals b (200 runs)', () => {
    fc.assert(
      fc.property(planBriefArb, (b) => {
        const req = requirementsFromBrief(b);
        expect(HomeRequirements.safeParse(req).success).toBe(true);
        const back = briefFromRequirements(req);
        expect(back.ok).toBe(true);
        if (back.ok) expect(back.brief).toEqual(b);
      }),
      fcOptions(3030, 200),
    );
  });

  it('round-trips the default brief', () => {
    const back = briefFromRequirements(requirementsFromBrief(DEFAULT_BRIEF));
    expect(back).toEqual({ ok: true, brief: DEFAULT_BRIEF, assumed: [] });
  });
});

describe('requirementsFromBrief', () => {
  it("with 'unknown', the default brief leaks nothing: plot and home null, no sources", () => {
    const r = requirementsFromBrief(DEFAULT_BRIEF, {}, { unquoted: 'unknown' });
    expect(r.plot).toBeNull();
    expect(r.home).toBeNull();
    expect(r.bedrooms).toBeNull();
    expect(r.bathrooms).toBeNull();
    expect(r.kitchen).toBeNull();
    expect(r.floors).toBeNull();
    expect(r.extras).toEqual([]);
    expect(r.vastu_mode).toBe('unknown');
    expect(r.budget).toBe('unknown');
    expect(r.units).toBe('imperial');
    expect(r.sources).toEqual({});
    expect(HomeRequirements.safeParse(r).success).toBe(true);
  });

  it("with 'unknown', only quoted fields are taken, marked said", () => {
    const r = requirementsFromBrief(
      { ...DEFAULT_BRIEF, bedrooms: 3 },
      { bedrooms: '3 bedrooms' },
      { unquoted: 'unknown' },
    );
    expect(r.bedrooms).toBe(3);
    expect(r.home).toBeNull();
    expect(r.sources).toEqual({ bedrooms: { kind: 'said', quote: '3 bedrooms' } });
  });

  it("with the default 'assume', every field holding a value is assumed", () => {
    const r = requirementsFromBrief(DEFAULT_BRIEF);
    expect(Object.keys(r.sources).sort()).toEqual(
      [
        'bathrooms',
        'bedrooms',
        'extras',
        'floors',
        'home',
        'kitchen',
        'plot',
        'priorities',
        'vastu_mode',
      ].sort(),
    );
    for (const s of Object.values(r.sources)) expect(s).toEqual({ kind: 'assumed', quote: null });
    // Unknown values carry no source: the default brief has no facing and an unknown budget.
    expect(r.sources.facing).toBeUndefined();
    expect(r.sources.budget).toBeUndefined();
    expect(r.vastu_mode).toBe('off');
  });

  it('marks quoted fields said, records vastu under vastu_mode, and trims long quotes', () => {
    const r = requirementsFromBrief(
      { ...DEFAULT_BRIEF, vastu: true, facing: 'east' },
      { vastu: 'as per vastu', facing: 'east facing', home: 'x'.repeat(150) },
    );
    expect(r.vastu_mode).toBe('follow');
    expect(r.sources.vastu_mode).toEqual({ kind: 'said', quote: 'as per vastu' });
    expect(r.sources.facing).toEqual({ kind: 'said', quote: 'east facing' });
    expect(r.sources.home).toEqual({ kind: 'said', quote: 'x'.repeat(120) });
    expect(r.sources.bedrooms).toEqual({ kind: 'assumed', quote: null });
    expect(HomeRequirements.safeParse(r).success).toBe(true);
  });
});

describe('briefFromRequirements', () => {
  it('needs the plot, never taking it from the base', () => {
    expect(briefFromRequirements(emptyRequirements())).toEqual({ ok: false, needs: ['plot'] });
    expect(
      briefFromRequirements({ ...emptyRequirements(), bedrooms: 3, home: 'villa' }, DEFAULT_BRIEF),
    ).toEqual({ ok: false, needs: ['plot'] });
  });

  it('fills other missing values from the base and lists them as assumed; facing stays null', () => {
    const r = briefFromRequirements(withPlot());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.brief.facing).toBeNull();
    expect(r.brief.home).toBe(DEFAULT_BRIEF.home);
    expect(r.brief.bedrooms).toBe(DEFAULT_BRIEF.bedrooms);
    expect([...r.assumed].sort()).toEqual(
      ['bathrooms', 'bedrooms', 'floors', 'home', 'kitchen'].sort(),
    );
    expect(PlanBriefKeys(r.brief)).not.toContain('floors');
  });

  it.each([
    ['follow', true],
    ['practical', true],
    ['off', false],
    ['unknown', false],
  ] as const)('vastu_mode %s maps to vastu %s', (mode, vastu) => {
    const r = briefFromRequirements(withPlot({ vastu_mode: mode }));
    expect(r.ok && r.brief.vastu).toBe(vastu);
  });

  it('BF-044: carries parking and attached baths, and the elder bedroom as elders', () => {
    const r = briefFromRequirements(
      withPlot({
        parking_cars: 2,
        elder_bedroom_ground: true,
        attached_baths: 1,
        bedrooms: 2,
        bathrooms: 2,
        north: { bearing_deg: 10, source: 'user' },
        units: 'metric',
        wishes: ['A big kitchen'],
        plot_area: { value: 1_200, unit: 'sq_ft' },
      }),
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.brief.parking_cars).toBe(2);
      expect(r.brief.attached_baths).toBe(1);
      expect(r.brief.priorities).toContain('elders');
      for (const k of ['elder_bedroom_ground', 'north', 'units'])
        expect(PlanBriefKeys(r.brief)).not.toContain(k);
      // And back: the brief's parking and attached baths reach the requirements once each.
      const req = requirementsFromBrief(r.brief);
      expect(req.parking_cars).toBe(2);
      expect(req.attached_baths).toBe(1);
      const again = briefFromRequirements(req);
      expect(again.ok && again.brief).toEqual(r.brief);
    }
  });

  const rooms = { bedrooms: 3, bathrooms: 2, kitchen: 'open' as const, extras: ['pooja' as const] };
  // What the web wizard's `startFloors` returned for these rooms before the move (D-BF-0305).
  const startFloorsGPlus2 = [
    { bedrooms: 3, bathrooms: 2, kitchen: 'open', extras: ['pooja'] },
    { bedrooms: 2, bathrooms: 2, kitchen: 'none', extras: [] },
  ];
  const startFloorsDuplex = [
    { bedrooms: 1, bathrooms: 1, kitchen: 'open', extras: ['pooja'] },
    { bedrooms: 2, bathrooms: 2, kitchen: 'none', extras: [] },
  ];

  it('two floors without a programme use the wizard split, marked assumed', () => {
    const r = briefFromRequirements(withPlot({ ...rooms, floors: { count: 2, layout: null } }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.brief.floors).toEqual(startFloorsGPlus2);
    expect(r.brief.kind).toBe('g_plus');
    expect(r.brief.stair).toBe('internal');
    expect(r.assumed).toContain('floors');
    expect(r.brief.floors).toEqual(
      defaultFloorProgramme({ ...DEFAULT_BRIEF, ...rooms }, 'g_plus', 2),
    );
  });

  it('a duplex without a programme uses the wizard split with an internal stair', () => {
    const r = briefFromRequirements(
      withPlot({ ...rooms, floors: { count: 2, layout: 'duplex' }, stair: 'external' }),
    );
    expect(r.ok && r.brief.floors).toEqual(startFloorsDuplex);
    expect(r.ok && r.brief.stair).toBe('internal');
  });

  it('three floors without a programme give a G+2 split', () => {
    const r = briefFromRequirements(withPlot({ ...rooms, floors: { count: 3, layout: null } }));
    expect(r.ok && r.brief.floors?.length).toBe(3);
  });

  it('returns needs instead of throwing for a layout the brief refuses', () => {
    const r = briefFromRequirements(withPlot({ ...rooms, floors: { count: 3, layout: 'duplex' } }));
    expect(r).toEqual({ ok: false, needs: ['floors'] });
  });
});

describe('applyRequirementPatch', () => {
  const base = requirementsFromBrief({ ...DEFAULT_BRIEF, bedrooms: 3, bathrooms: 3 });

  it('sets said with the quote, leaves other sources untouched, and drops nothing', () => {
    const patch = RequirementPatch.parse({
      parking_cars: 1,
      elder_bedroom_ground: true,
      quotes: [
        { field: 'parking_cars', quote: 'parking for one car' },
        { field: 'elder_bedroom_ground', quote: 'a ground floor room for my parents' },
      ],
    });
    const { requirements, dropped } = applyRequirementPatch(base, patch, 'said');
    expect(dropped).toEqual([]);
    expect(requirements.parking_cars).toBe(1);
    expect(requirements.elder_bedroom_ground).toBe(true);
    expect(requirements.sources.parking_cars).toEqual({
      kind: 'said',
      quote: 'parking for one car',
    });
    const { parking_cars: _p, elder_bedroom_ground: _e, ...others } = requirements.sources;
    expect(others).toEqual(base.sources);
    expect(HomeRequirements.safeParse(requirements).success).toBe(true);
    expect(base.parking_cars).toBeNull();
  });

  it('records answered with the answer label', () => {
    const { requirements } = applyRequirementPatch(
      base,
      { units: 'metric', quotes: [{ field: 'units', quote: 'Metres' }] },
      'answered',
    );
    expect(requirements.sources.units).toEqual({ kind: 'answered', quote: 'Metres' });
  });

  it('drops a value without a quote and leaves the requirements unchanged', () => {
    const out = applyRequirementPatch(base, { parking_cars: 2, quotes: [] }, 'said');
    expect(out.dropped).toEqual(['parking_cars']);
    expect(out.requirements).toEqual(base);
  });

  it('drops attached baths above the bedrooms and leaves the requirements unchanged', () => {
    const r = withPlot({ bedrooms: 2, bathrooms: 4 });
    const out = applyRequirementPatch(
      r,
      { attached_baths: 3, quotes: [{ field: 'attached_baths', quote: 'all attached' }] },
      'said',
    );
    expect(out.dropped).toEqual(['attached_baths']);
    expect(out.requirements).toEqual(r);
  });

  it('applies bedrooms before the attached baths they limit', () => {
    const out = applyRequirementPatch(
      withPlot({ bedrooms: 2, bathrooms: 3 }),
      {
        bedrooms: 3,
        attached_baths: 3,
        quotes: [
          { field: 'bedrooms', quote: '3 bedrooms' },
          { field: 'attached_baths', quote: 'all attached' },
        ],
      },
      'said',
    );
    expect(out.dropped).toEqual([]);
    expect(out.requirements.attached_baths).toBe(3);
  });

  it('accepts a vastu quote for vastu_mode and removes the source when set back to unknown', () => {
    const on = applyRequirementPatch(
      base,
      { vastu_mode: 'follow', quotes: [{ field: 'vastu', quote: 'vastu compliant' }] },
      'said',
    );
    expect(on.requirements.sources.vastu_mode).toEqual({ kind: 'said', quote: 'vastu compliant' });
    const off = applyRequirementPatch(
      on.requirements,
      { vastu_mode: 'unknown', quotes: [{ field: 'vastu_mode', quote: 'not sure about vastu' }] },
      'said',
    );
    expect(off.requirements.sources.vastu_mode).toBeUndefined();
  });

  it('a new floor count clears a programme that no longer agrees', () => {
    const r = requirementsFromBrief({
      ...DEFAULT_BRIEF,
      floors: [{ bedrooms: 2, bathrooms: 2, kitchen: 'closed', extras: [] }],
    });
    const out = applyRequirementPatch(
      r,
      { floors: { count: 2, layout: null }, quotes: [{ field: 'floors', quote: 'two floors' }] },
      'said',
    );
    expect(out.dropped).toEqual([]);
    expect(out.requirements.floor_programme).toBeUndefined();
    expect(out.requirements.floors).toEqual({ count: 2, layout: null });
  });

  it('never throws on a value the schema refuses', () => {
    const out = applyRequirementPatch(
      base,
      { bedrooms: 9, quotes: [{ field: 'bedrooms', quote: '9 bedrooms' }] },
      'said',
    );
    expect(out.dropped).toEqual(['bedrooms']);
    expect(out.requirements).toEqual(base);
  });
});

function PlanBriefKeys(b: PlanBrief): string[] {
  return Object.keys(b);
}
