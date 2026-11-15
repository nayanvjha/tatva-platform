import { resolveNorth, vastuArea, zoneGrid } from '@tatva/design';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { VastuZoneLayer } from './canvas/VastuZoneLayer';
import { vastuTestPlan } from './vastu-test-utils';

/** BF-193 requirement 11: the zone grid overlay, turned to north. */

const gridFor = (bearing: number | null, facing: 'north' | null = null) => {
  const plan = vastuTestPlan(undefined, {
    facing,
    north: bearing === null ? null : { bearing_deg: bearing, source: 'user', note: null },
  });
  const n = resolveNorth(plan);
  const a = vastuArea(plan);
  return n && a ? zoneGrid(a, n.bearing_deg) : null;
};

describe('VastuZoneLayer', () => {
  it('draws nine labelled cells and a north arrow, turned to north', () => {
    const g = gridFor(30)!;
    const html = renderToStaticMarkup(
      <svg>
        <VastuZoneLayer grid={g} show fontMm={200} />
      </svg>,
    );
    expect(html).toContain('data-bearing="30"');
    expect((html.match(/data-zone=/g) ?? []).length).toBe(9);
    for (const w of ['north-east', 'south-west', 'centre']) expect(html).toContain(`>${w}<`);
    expect(html).toContain('data-testid="vastu-north-arrow"');
    expect(html).toContain('aria-hidden="true"');
    // Turned: the north-east cell of a 30 degree grid is not the sheet's top right square.
    const g0 = gridFor(0)!;
    expect(g.cells.ne).not.toEqual(g0.cells.ne);
  });

  it('off draws nothing; a card focus draws only that cell', () => {
    const g = gridFor(0)!;
    expect(renderToStaticMarkup(<VastuZoneLayer grid={g} show={false} fontMm={200} />)).toBe('');
    const html = renderToStaticMarkup(
      <svg>
        <VastuZoneLayer grid={g} show={false} focus="se" fontMm={200} />
      </svg>,
    );
    expect((html.match(/data-zone=/g) ?? []).length).toBe(1);
    expect(html).toContain('data-zone="se"');
  });

  it('is unavailable without a direction (no grid)', () => {
    expect(gridFor(null, null)).toBeNull();
    expect(gridFor(null, 'north')).not.toBeNull();
  });
});
