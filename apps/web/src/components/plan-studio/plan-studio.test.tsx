import type { PlanScene } from '@tatva/contracts';
import {
  analysePlan,
  applyPlanCommand,
  createBlankPlan,
  selectionFromIds,
  validatePlan,
  DEFAULT_BRIEF,
  downgradePlan,
  generateHome,
  generatePlans,
  isHardFinding,
  PLAN_GENERATOR_VERSION,
} from '@tatva/design';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { PlanThumb } from './BriefWizard';
import { DXF_LAYER_CAPTION, ExportDialog } from './ExportDialog';
import { roomLabel } from './a11y/names';
import { planOutline } from './a11y/outline';
import { PlanOutline } from './PlanOutline';
import { area, len, safeFileName } from './format';
import { Inspector } from './Inspector';
import { SHORTCUTS } from './shortcuts';
import { ShortcutSheet } from './ShortcutSheet';
import { AnnotationLayer } from './canvas/AnnotationLayer';
import { LayersPanel } from './LayersPanel';
import {
  addVersion,
  deletePlan,
  listPlans,
  listVersions,
  loadPlan,
  MAX_VERSIONS,
  readPlanFile,
  savePlan,
} from './store';

class MemoryStorage {
  private m = new Map<string, string>();
  getItem(k: string) {
    return this.m.has(k) ? this.m.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

beforeEach(() => {
  (globalThis as unknown as { window: { localStorage: MemoryStorage } }).window = {
    localStorage: new MemoryStorage(),
  };
});

describe('plan store (on this device)', () => {
  it('saves, lists, loads and deletes a plan', async () => {
    const plan = createBlankPlan('Flat 12B');
    expect((await savePlan('p1', plan)).ok).toBe(true);
    expect((await listPlans()).map((p) => p.name)).toEqual(['Flat 12B']);
    expect((await loadPlan('p1'))?.name).toBe('Flat 12B');
    await deletePlan('p1');
    expect(await listPlans()).toEqual([]);
    expect(await loadPlan('p1')).toBeNull();
  });

  it('refuses a damaged or out-of-range plan instead of trusting it', async () => {
    const bad = { ...createBlankPlan('Bad'), walls: [{ id: 'w1', a: 'x', b: 'y' }] } as never;
    expect((await savePlan('p2', bad)).ok).toBe(false);
    window.localStorage.setItem('tatva.plans.plan.v1.p3', '{"schema":"plan-1"');
    expect(await loadPlan('p3')).toBeNull();
  });

  it('a layout from generateHome saves with its generator stamp and no hard finding (BF-043)', async () => {
    const res = generateHome({ ...DEFAULT_BRIEF, bedrooms: 3 }, null, { engine: 'v2' });
    if (!res.ok) throw new Error('fixture');
    const scene = res.options[0]!.scene;
    expect(validatePlan(scene).filter(isHardFinding)).toEqual([]);
    expect((await savePlan('p5', scene)).ok).toBe(true);
    expect((await loadPlan('p5'))?.origin.generator).toEqual({
      engine: 'v2',
      version: PLAN_GENERATOR_VERSION,
    });
    await deletePlan('p5');
  });

  it('keeps at most 20 named versions', async () => {
    const plan = createBlankPlan('V');
    for (let i = 0; i < MAX_VERSIONS + 3; i++) await addVersion('p4', `v${i}`, plan);
    expect(await listVersions('p4')).toHaveLength(MAX_VERSIONS);
  });
});

describe('plan-2 on this device (DS-006)', () => {
  const room = () =>
    applyPlanCommand(createBlankPlan('Flat 12B'), {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 3_000,
      name: 'Bedroom',
      room_type: 'bedroom',
    });

  it('loads a plan-1 draft saved before plan-2 as plan-2, and saves plan-2', async () => {
    const v1 = downgradePlan(room())!;
    expect(v1.schema).toBe('plan-1');
    window.localStorage.setItem('tatva.plans.plan.v1.old', JSON.stringify(v1));
    window.localStorage.setItem(
      'tatva.plans.versions.v1.old',
      JSON.stringify([{ id: 'v1', label: 'Before', at: '2026-11-01T10:00:00.000Z', scene: v1 }]),
    );
    const loaded = (await loadPlan('old'))!;
    expect(loaded.schema).toBe('plan-2');
    expect(downgradePlan(loaded)).toEqual(v1);
    expect((await listVersions('old'))[0]!.scene.schema).toBe('plan-2');
    expect((await savePlan('old', loaded)).ok).toBe(true);
    const stored = JSON.parse(window.localStorage.getItem('tatva.plans.plan.v1.old')!) as {
      schema: string;
    };
    expect(stored.schema).toBe('plan-2');
  });

  it('keeps furniture and annotations through an edit and a save', async () => {
    const base = room();
    const plan: PlanScene = {
      ...base,
      furniture: [
        {
          id: 'f1',
          level_id: 'l1',
          item: { kind: 'demo_template', ref: 'bed-q', variant_ref: null, label: 'Queen bed' },
          category: 'bed',
          x_mm: 2_000,
          y_mm: 1_500,
          rotation_deg: 0,
          size: {
            width_mm: 1_600,
            depth_mm: 2_000,
            height_mm: 500,
            source: 'demo_template',
            note: null,
          },
          elevation_mm: 0,
          front_access: 'none',
          floor_layer: false,
          layer_id: null,
          locked: false,
        },
      ],
      annotations: [
        {
          id: 'a1',
          level_id: 'l1',
          kind: 'room_note',
          at: { x_mm: 1_000, y_mm: 1_000 },
          text: 'Window seat',
          target_id: base.rooms[0]!.id,
          rotation_deg: 0,
          size: 'small',
          layer_id: null,
        },
      ],
    };
    const edited = applyPlanCommand(plan, { type: 'set_name', name: 'Flat 12B, v2' });
    expect(edited.furniture).toEqual(plan.furniture);
    expect(edited.annotations).toEqual(plan.annotations);
    expect((await savePlan('p5', edited)).ok).toBe(true);
    expect((await loadPlan('p5'))!.furniture).toEqual(plan.furniture);
  });

  it('imports plan-1 and plan-2 files and refuses a newer schema', () => {
    const v1 = downgradePlan(room())!;
    const a = readPlanFile(JSON.parse(JSON.stringify(v1)));
    expect(a.ok && a.scene.schema).toBe('plan-2');
    const b = readPlanFile(JSON.parse(JSON.stringify(room())));
    expect(b.ok).toBe(true);
    const newer = readPlanFile({ ...room(), schema: 'plan-3' });
    expect(newer).toEqual({
      ok: false,
      reason: 'This plan file was made by a newer version of Tatva.',
    });
    const junk = readPlanFile({ hello: 'world' });
    expect(junk.ok).toBe(false);
    if (!junk.ok) expect(junk.reason).toMatch(/not a Tatva plan file/);
  });
});

describe('formatting', () => {
  it('shows millimetres or feet and inches', () => {
    expect(len(3_600, 'metric')).toBe('3,600 mm');
    expect(len(3_600, 'imperial')).toBe('11 ft 10 in');
    expect(area(12_000_000, 'metric')).toBe('12 m²');
    expect(safeFileName('3BHK, 9 m by 12 m (A)')).toBe('3BHK-9-m-by-12-m-A');
  });
});

describe('plan thumbnail', () => {
  it('draws every room of a generated layout', () => {
    const res = generatePlans(DEFAULT_BRIEF);
    if (!res.ok) throw new Error('no plan');
    const html = renderToStaticMarkup(
      <PlanThumb scene={res.variants[0]!.scene} label="Layout A" />,
    );
    expect(html).toContain('aria-label="Layout A"');
    expect((html.match(/<polygon/g) ?? []).length).toBe(res.variants[0]!.scene.rooms.length);
  });
});

describe('multi-select inspector (DS-028)', () => {
  it('summarises the selection and offers the group actions and a common wall editor', () => {
    let plan = applyPlanCommand(createBlankPlan('Multi'), {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 3_000,
      name: 'Bedroom',
      room_type: 'bedroom',
    });
    plan = applyPlanCommand(plan, {
      type: 'add_opening',
      opening: {
        wall_id: 'w1',
        kind: 'door',
        offset_mm: 1_500,
        width_mm: 900,
        height_mm: 2_100,
        sill_mm: 0,
        swing: 'left',
        side: 1,
      },
    });
    const analysis = analysePlan(plan);
    const render = (ids: string[]) =>
      renderToStaticMarkup(
        <Inspector
          plan={plan}
          analysis={analysis}
          selection={selectionFromIds(plan, ids)}
          findings={validatePlan(plan, analysis)}
          units="metric"
          run={() => {}}
          onSelect={() => {}}
        />,
      );
    const mixed = render(['w1', 'w2', 'w3', plan.openings[0]!.id]);
    expect(mixed).toContain('4 selected');
    expect(mixed).toContain('3 walls, 1 door');
    for (const label of ['Rotate left', 'Rotate right', 'Duplicate', 'Delete all'])
      expect(mixed).toContain(label);
    expect(mixed).not.toContain('Thickness');
    const walls = render(['w1', 'w2']);
    expect(walls).toContain('Thickness');
    // DS-014: the four wall types by their display names.
    expect(walls).toContain('External');
    expect(walls).toContain('Glass');
    // One item keeps the PS-1 panel.
    expect(render(['w1'])).toContain('Length (moves the far end)');
  });
});

describe('shortcut sheet (DS-029)', () => {
  it('lists every shortcut in the registry, by group', () => {
    const html = renderToStaticMarkup(<ShortcutSheet open onClose={() => {}} />);
    for (const s of SHORTCUTS) expect(html).toContain(`data-shortcut="${s.id}"`);
    for (const g of ['Tools', 'Edit', 'Selection', 'View']) expect(html).toContain(`>${g}</h3>`);
    expect(html).toMatch(/(Ctrl|Cmd) \+ Shift \+ Z or (Ctrl|Cmd) \+ Y/);
  });
});

describe('notes render as text (DS-029)', () => {
  it('markup in a note is escaped, never parsed', () => {
    const p = applyPlanCommand(createBlankPlan('Notes'), {
      type: 'add_annotation',
      text: '<script>alert(1)</script><img src=x onerror=alert(2)>',
      at: { x_mm: 0, y_mm: 0 },
    });
    const html = renderToStaticMarkup(
      <svg>
        <AnnotationLayer
          plan={p}
          analysis={analysePlan(p)}
          units="metric"
          fontMm={200}
          selectedDims={new Set()}
          selectedNotes={new Set()}
          roomSizes={{ all: false, rooms: {} }}
        />
      </svg>,
    );
    expect(html).toContain(
      '&lt;script&gt;alert(1)&lt;/script&gt;&lt;img src=x onerror=alert(2)&gt;',
    );
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
  });
});

describe('layers panel (DS-029)', () => {
  it('lists the eight layers with Shown and Unlocked toggle buttons', () => {
    const html = renderToStaticMarkup(<LayersPanel plan={createBlankPlan('L')} run={() => {}} />);
    for (const k of [
      'walls',
      'openings',
      'rooms',
      'furniture',
      'stairs',
      'annotations',
      'dimensions',
      'underlay',
    ])
      expect(html).toContain(`data-layer="${k}"`);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(8);
    expect(html).toContain('Shown');
    expect(html).toContain('Unlocked');
    expect(html).toContain('No furniture yet');
  });
});

describe('plan as a list (DS-030)', () => {
  const threeBhk = () => {
    const res = generatePlans({ ...DEFAULT_BRIEF, bedrooms: 3 });
    if (!res.ok) throw new Error('no plan');
    return res.variants[0]!.scene;
  };

  it('lists every room of a generated 3BHK with size, area in both units, openings and links', () => {
    const plan = threeBhk();
    const an = analysePlan(plan);
    const data = planOutline(plan, an, validatePlan(plan, an), 'ai_generated');
    expect(data.rooms).toHaveLength(plan.rooms.length);
    expect(data.rooms.filter((r) => r.type === 'Bedroom' || /bedroom/i.test(r.type)).length).toBe(
      3,
    );
    for (const r of data.rooms) {
      expect(r.size).toMatch(/mm by .* mm \(\d+ ft \d+ in by \d+ ft \d+ in\)$/);
      expect(r.area).toMatch(/m² \(\d+ sq ft\)$/);
    }
    // Every door joins two rooms, and both rooms list each other.
    const linked = data.rooms.filter((r) => r.opensInto.length > 0);
    expect(linked.length).toBeGreaterThan(plan.rooms.length / 2);
    for (const r of linked)
      for (const o of r.opensInto)
        expect(data.rooms.find((x) => x.id === o.id)?.opensInto.map((x) => x.id)).toContain(r.id);
    expect(data.totals.rooms).toBe(an.rooms.filter((r) => r.polygon).length);
    expect(data.totals.doors).toBe(plan.openings.filter((o) => o.kind === 'door').length);

    const html = renderToStaticMarkup(
      <PlanOutline
        plan={plan}
        analysis={an}
        findings={validatePlan(plan, an)}
        status="ai_generated"
        headingId="h"
        onSelect={() => {}}
      />,
    );
    for (const r of plan.rooms) expect(html).toContain(`>${r.name}</button>`);
    expect(html).toContain('Status: Tatva AI generated.');
  });

  it('shows markup in a room name as text, in the list and in the canvas name', () => {
    const plan = applyPlanCommand(threeBhk(), {
      type: 'update_room',
      id: threeBhk().rooms[0]!.id,
      name: '<b onclick="x()">Hall</b>',
    });
    const an = analysePlan(plan);
    const html = renderToStaticMarkup(
      <PlanOutline
        plan={plan}
        analysis={an}
        findings={[]}
        status="user_edited"
        headingId="h"
        onSelect={() => {}}
      />,
    );
    expect(html).toContain('&lt;b onclick=&quot;x()&quot;&gt;Hall&lt;/b&gt;');
    expect(html).not.toContain('<b onclick');
    const g = an.rooms.find((r) => r.room.id === plan.rooms[0]!.id)!;
    expect(roomLabel(an, g, 'metric').startsWith('<b onclick="x()">Hall</b>, ')).toBe(true);
  });
});

describe('wall types, columns and area definitions (DS-014)', () => {
  const base = () => {
    let plan = applyPlanCommand(createBlankPlan('Faces'), {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 3_000,
      name: 'Bedroom',
      room_type: 'bedroom',
    });
    plan = applyPlanCommand(plan, {
      type: 'add_column',
      x_mm: 2_000,
      y_mm: 1_500,
      width_mm: 300,
      depth_mm: 450,
      id: 'col1',
    });
    return plan;
  };
  const inspect = (plan: PlanScene, ids: string[]) => {
    const analysis = analysePlan(plan);
    return renderToStaticMarkup(
      <Inspector
        plan={plan}
        analysis={analysis}
        selection={selectionFromIds(plan, ids)}
        findings={validatePlan(plan, analysis)}
        units="metric"
        run={() => {}}
        onSelect={() => {}}
      />,
    );
  };

  it('the wall panel offers the four types by name', () => {
    const html = inspect(base(), ['w1']);
    for (const t of ['External', 'Internal', 'Partition', 'Glass']) expect(html).toContain(t);
    expect(html).toContain('>Type<');
  });

  it('the column panel shows its sizes and the structural note', () => {
    const html = inspect(base(), ['col1']);
    expect(html).toContain('Column');
    expect(html).toContain('Width');
    expect(html).toContain('Depth');
    expect(html).toContain(
      'Drawn only. Tatva does not size columns or beams. A structural engineer does.',
    );
    expect(html).toContain('Delete column');
  });

  it('the room panel reads the floor area inside the walls, less the column', () => {
    const html = inspect(base(), ['room1']);
    expect(html).toContain('Floor area inside the walls');
    expect(html).toContain('less the columns standing in the room');
    expect(html).not.toContain('approximate');
  });
});

describe('Export dialog DXF card (DS-062)', () => {
  it('lists the shared layer standard, not the retired TEXT layer', () => {
    expect(DXF_LAYER_CAPTION).toBe(
      'Millimetres. Layers WALLS, OPENINGS, STRUCTURE, FURNITURE, DIMS, NOTES, ROOMS and STAIRS. Opens in AutoCAD and most CAD tools.',
    );
    const plan = applyPlanCommand(createBlankPlan('Flat'), {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 3_000,
      name: 'Bedroom',
      room_type: 'bedroom',
    });
    const html = renderToStaticMarkup(
      <ExportDialog open onClose={() => {}} plan={plan} status="user_edited" has3d={false} />,
    );
    expect(html).toContain('DXF for CAD');
    expect(html).toContain('ROOMS and STAIRS');
    expect(html).not.toContain('TEXT.');
    // An empty plan still offers its file and says what it holds.
    const empty = renderToStaticMarkup(
      <ExportDialog
        open
        onClose={() => {}}
        plan={createBlankPlan('Empty')}
        status="user_edited"
        has3d={false}
      />,
    );
    expect(empty).toContain('Empty floor: the file holds only notes');
  });
});
