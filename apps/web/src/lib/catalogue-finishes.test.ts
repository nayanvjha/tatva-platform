import { CODE_FINISHES, finishById, simpleFinishes } from '@tatva/design';
import { describe, expect, it } from 'vitest';
import { readCatalogueFinishes } from './catalogue';

/** Scenario 2 W0.06 (AS-3): Plan Studio finishes read the catalogue, falling back to code. */
const json = (status: number, body: unknown) => () =>
  Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  );
const row = (slug: string, hex: string) => {
  const f = finishById(slug)!;
  return {
    slug,
    label: `Catalogue ${slug}`,
    family: f.family,
    tone: f.tone,
    swatch_hex: hex,
    surfaces: [...f.surfaces],
    tile_width_mm: null,
    tile_height_mm: null,
    roughness: null,
    metalness: null,
    sheen: null,
    finish_note: null,
    verification: 'demo_template',
    textured: false,
    attribution: null,
  };
};

describe('readCatalogueFinishes', () => {
  it('uses the code list while the catalogue is off or unreachable', async () => {
    expect(
      await readCatalogueFinishes(
        json(404, { error: { code: 'NOT_FOUND', message: 'x', details: {}, request_id: 'r' } }),
      ),
    ).toBe(CODE_FINISHES);
  });

  it('reads swatches by slug and keeps the code label (no visible change)', async () => {
    const list = await readCatalogueFinishes(
      json(200, { data: [row('marble-white', '#E7E3DC'), row('paint-olive', '#7F7D60')] }),
    );
    expect(finishById('paint-olive', list)).toMatchObject({
      label: finishById('paint-olive')!.label,
      hex: '#7F7D60',
    });
    // A plan id the catalogue did not send still resolves from the code list.
    expect(finishById('kota-stone', list)?.hex).toBe(finishById('kota-stone')!.hex);
    expect(simpleFinishes('wall', list).find((f) => f.id === 'paint-olive')?.hex).toBe('#7F7D60');
  });
});
