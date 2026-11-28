import { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  analysePlan,
  applyPlanCommand,
  applyPlanCommands,
  checkBrief,
  compassZone,
  createBlankPlan,
  currentStatus,
  DEFAULT_BRIEF,
  detectWalls,
  generatePlans,
  isUnscaledEstimate,
  joinWallEnds,
  levelUnderlay,
  normalisePlanProvenance,
  parseBrief,
  parsePlanEdit,
  planDxf,
  planQuantities,
  planSvg,
  previewCommands,
  redoPlan,
  runPlan,
  startPlanHistory,
  statusLadder,
  tracedSource,
  UNSCALED_TRACED_NOTE,
  undoPlan,
  validatePlan,
  wallBoxes,
} from './index';

const box = (name = 'Test') =>
  applyPlanCommand(createBlankPlan(name), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_000,
    name: 'Bedroom',
    room_type: 'bedroom',
  });

describe('analysePlan: rooms from walls (D-PS-04)', () => {
  it('traces one rectangular room', () => {
    const an = analysePlan(box());
    expect(an.faces).toHaveLength(1);
    expect(an.rooms[0]!.area_mm2).toBe(12_000_000);
    expect(an.rooms[0]!.rectangle).toBe(true);
    // Net area is less than centre-line area by half of each 115 mm wall.
    // DS-014: the true area inside the 115 mm wall faces (PS-1 subtracted half of each wall,
    // counting the corners twice: 11,195,000).
    expect(an.rooms[0]!.net_area_mm2).toBe((4_000 - 115) * (3_000 - 115));
  });

  it('splits a room with a T-junction wall drawn to the middle of a wall', () => {
    let p = box();
    p = applyPlanCommand(p, { type: 'add_wall', a: { x: 2_000, y: 0 }, b: { x: 2_000, y: 3_000 } });
    // The new half is named on its own ("Room 2") as the drawn wall closes it.
    const an = analysePlan(p);
    expect(an.faces).toHaveLength(2);
    // The label that sat on the new wall moves into one half; the new room takes the other.
    expect(an.rooms.map((r) => r.area_mm2).sort()).toEqual([6_000_000, 6_000_000]);
  });

  it('reports an open room instead of drawing it', () => {
    let p = box();
    p = applyPlanCommand(p, { type: 'remove_wall', id: p.walls[0]!.id });
    const findings = validatePlan(p);
    expect(findings.some((f) => f.rule_id === 'PL-GEO-01')).toBe(true);
  });

  it('does not double a wall drawn over an existing one', () => {
    let p = box();
    const before = p.walls.length;
    p = applyPlanCommand(p, { type: 'add_wall', a: { x: 0, y: 0 }, b: { x: 4_000, y: 0 } });
    expect(p.walls).toHaveLength(before);
    expect(validatePlan(p).some((f) => f.rule_id === 'PL-GEO-02')).toBe(false);
  });
});

describe('commands and history', () => {
  it('names a newly closed area "Room 1" when drawing closes it', () => {
    let p = createBlankPlan('Draw');
    const pts = [
      { x: 0, y: 0 },
      { x: 3_000, y: 0 },
      { x: 3_000, y: 3_000 },
      { x: 0, y: 3_000 },
    ];
    for (let i = 0; i < 4; i++)
      p = applyPlanCommand(p, { type: 'add_wall', a: pts[i]!, b: pts[(i + 1) % 4]! });
    expect(p.rooms.map((r) => r.name)).toEqual(['Room 1']);
    expect(analysePlan(p).rooms[0]!.area_mm2).toBe(9_000_000);
  });

  it('undo and redo walk the history', () => {
    let h = startPlanHistory(createBlankPlan('H'));
    h = runPlan(h, { type: 'add_wall', a: { x: 0, y: 0 }, b: { x: 3_000, y: 0 } });
    h = runPlan(h, { type: 'add_wall', a: { x: 3_000, y: 0 }, b: { x: 3_000, y: 3_000 } });
    expect(h.present.walls).toHaveLength(2);
    h = undoPlan(h);
    expect(h.present.walls).toHaveLength(1);
    h = redoPlan(h);
    expect(h.present.walls).toHaveLength(2);
    // The second wall reused the first wall's end node.
    expect(h.present.nodes).toHaveLength(3);
  });

  it('stretches a room by one side and moves the shared wall with it', () => {
    let p = box();
    p = applyPlanCommand(p, { type: 'add_wall', a: { x: 2_000, y: 0 }, b: { x: 2_000, y: 3_000 } });
    const an0 = analysePlan(p);
    const leftId = an0.rooms.find(
      (r) => r.polygon && Math.max(...r.polygon.map((q) => q.x)) <= 2_000,
    )!.room.id;
    p = applyPlanCommand(p, { type: 'update_room', id: leftId, name: 'Left' });
    const rightId = p.rooms.find((r) => r.id !== leftId)!.id;
    p = applyPlanCommand(p, {
      type: 'update_room',
      id: rightId,
      name: 'Right',
      room_type: 'study',
    });
    const left = leftId;
    const q = applyPlanCommand(p, {
      type: 'move_room_side',
      id: left,
      side: 'east',
      delta_mm: 500,
    });
    const an = analysePlan(q);
    expect(an.rooms.find((r) => r.room.id === left)!.area_mm2).toBe(7_500_000);
    expect(an.rooms.find((r) => r.room.name === 'Right')!.area_mm2).toBe(4_500_000);
    expect(q.origin.edited).toBe(true);
  });

  it('refuses a client claim of site verification', () => {
    const p = box();
    expect(() =>
      applyPlanCommand(p, {
        type: 'set_wall_source',
        ids: [p.walls[0]!.id],
        source: 'site_verified',
      }),
    ).toThrow();
    const claimed = {
      ...p,
      walls: p.walls.map((w) => ({
        ...w,
        length: { ...w.length, source: 'site_verified' as const },
      })),
    };
    const fixed = normalisePlanProvenance(claimed, 1);
    expect(fixed.walls.every((w) => w.length.source === 'sensor')).toBe(true);
  });
});

describe('generatePlans (deterministic, spec §8.2)', () => {
  const briefs = [
    { ...DEFAULT_BRIEF, bedrooms: 1, bathrooms: 1, plot_width_mm: 7_500, plot_depth_mm: 10_000 },
    {
      ...DEFAULT_BRIEF,
      bedrooms: 2,
      bathrooms: 2,
      plot_width_mm: 9_000,
      plot_depth_mm: 12_000,
      extras: ['pooja' as const],
    },
    {
      ...DEFAULT_BRIEF,
      bedrooms: 3,
      bathrooms: 3,
      plot_width_mm: 9_150,
      plot_depth_mm: 12_200,
      extras: ['pooja' as const, 'utility' as const, 'balcony' as const],
      kitchen: 'open' as const,
    },
    {
      ...DEFAULT_BRIEF,
      bedrooms: 4,
      bathrooms: 4,
      plot_width_mm: 12_000,
      plot_depth_mm: 15_000,
      extras: ['study' as const, 'store' as const],
    },
  ];

  for (const brief of briefs) {
    it(`${brief.bedrooms}BHK gives three valid, closed, reachable plans`, () => {
      const res = generatePlans(brief);
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.variants.map((v) => v.key)).toEqual(['A', 'B', 'C']);
      for (const v of res.variants) {
        expect(PlanScene.safeParse(v.scene).success).toBe(true);
        const findings = validatePlan(v.scene);
        const hard = findings.filter((f) => f.severity === 'error' || f.rule_id === 'PL-GEO-04');
        expect(hard, `${v.key}: ${hard.map((f) => f.message).join(' | ')}`).toEqual([]);
        const an = analysePlan(v.scene);
        expect(an.rooms.every((r) => r.polygon !== null)).toBe(true);
        // Every bedroom asked for is there.
        expect(
          v.scene.rooms.filter((r) =>
            ['bedroom', 'master_bedroom', 'kids_bedroom'].includes(r.type),
          ),
        ).toHaveLength(brief.bedrooms);
        expect(v.scene.rooms.filter((r) => r.type === 'bathroom')).toHaveLength(brief.bathrooms);
        // Entrance on the top (y = 0) side.
        expect(v.scene.openings.some((o) => o.width_mm === 1_000 && o.kind === 'door')).toBe(true);
      }
    });
  }

  it('is repeatable', () => {
    const a = generatePlans(briefs[2]!);
    const b = generatePlans(briefs[2]!);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('reports its real stages', () => {
    const stages: string[] = [];
    generatePlans(briefs[1]!, (s, v) => stages.push(`${s}:${v ?? ''}`));
    expect(stages[0]).toBe('reading_brief:');
    expect(stages.filter((s) => s.startsWith('checking'))).toHaveLength(3);
  });

  it('refuses a brief that cannot fit, with the smallest change', () => {
    const res = checkBrief({
      ...DEFAULT_BRIEF,
      bedrooms: 4,
      bathrooms: 4,
      plot_width_mm: 6_000,
      plot_depth_mm: 7_000,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.suggestion).toMatch(/Remove a bedroom|depth/);
  });

  it("marks interior lengths as Tatva AI estimates and the plot as the person's", () => {
    const res = generatePlans(briefs[1]!);
    if (!res.ok) throw new Error('no plan');
    const s = res.variants[0]!.scene;
    expect(
      s.walls.filter((w) => w.kind === 'exterior').every((w) => w.length.source === 'user'),
    ).toBe(true);
    expect(
      s.walls.filter((w) => w.kind === 'interior').every((w) => w.length.source === 'ai_estimate'),
    ).toBe(true);
    const ladder = statusLadder(s, validatePlan(s), null);
    expect(ladder.find((x) => x.step === 'ai_generated')!.reached).toBe(true);
    expect(ladder.find((x) => x.step === 'geometry_validated')!.reached).toBe(false);
    expect(currentStatus(ladder)).toBe('rule_checked');
  });
});

describe('language (fixed grammar, not a model)', () => {
  it('reads an Indian brief', () => {
    const r = parseBrief(
      '3BHK east facing 30x40, pooja room, open kitchen, parents stay with us, vastu',
    );
    expect(r.brief.bedrooms).toBe(3);
    expect(r.brief.facing).toBe('east');
    expect(r.brief.plot_width_mm).toBe(9_150);
    expect(r.brief.plot_depth_mm).toBe(12_200);
    expect(r.brief.extras).toContain('pooja');
    expect(r.brief.kitchen).toBe('open');
    expect(r.brief.priorities).toContain('elders');
    expect(r.brief.vastu).toBe(true);
  });

  it('never guesses orientation', () => {
    expect(parseBrief('2bhk 9 x 12 m').brief.facing).toBeNull();
  });

  it('turns an edit into commands with a numeric preview', () => {
    const res = generatePlans({ ...DEFAULT_BRIEF, bedrooms: 2, bathrooms: 2 });
    if (!res.ok) throw new Error('no plan');
    const s = res.variants[0]!.scene;
    const e = parsePlanEdit('make the kitchen 300 mm wider', s);
    expect(e.ok).toBe(true);
    if (!e.ok) return;
    const p = previewCommands(s, e.commands);
    expect(p.ok).toBe(true);
    expect(p.lines.join(' ')).toMatch(/Kitchen/);
    const swap = parsePlanEdit('swap bedroom 2 and master bedroom', s);
    expect(swap.ok).toBe(true);
    const bad = parsePlanEdit('make it nicer', s);
    expect(bad.ok).toBe(false);
  });

  it('style changes never move a coordinate', () => {
    const res = generatePlans(DEFAULT_BRIEF);
    if (!res.ok) throw new Error('no plan');
    const s = res.variants[0]!.scene;
    const e = parsePlanEdit('use marble floors', s);
    if (!e.ok) throw new Error(e.reason);
    const after = applyPlanCommands(s, e.commands);
    expect(after.nodes).toEqual(s.nodes);
    expect(after.style.floor).toBe('marble-white');
  });
});

describe('outputs', () => {
  const res = generatePlans({ ...DEFAULT_BRIEF, bedrooms: 3, bathrooms: 2 });
  if (!res.ok) throw new Error('no plan');
  const s = res.variants[0]!.scene;

  it('quantities carry the state they rest on', () => {
    const q = planQuantities(s);
    expect(q.find((x) => x.id === 'carpet')!.depends_on_state).toBe('estimated');
    expect(q.find((x) => x.id === 'doors')!.quantity).toBeGreaterThan(4);
  });

  it('writes DXF with named layers and SVG with room names', () => {
    const dxf = planDxf(s);
    expect(dxf).toContain('WALLS');
    expect(dxf).toContain('ROOMS');
    expect(dxf.trim().endsWith('EOF')).toBe(true);
    const svg = planSvg(s, { title: true, status: 'Rule checked' });
    expect(svg).toContain('Master bedroom');
    expect(svg).toContain('not for construction');
  });

  it('DXF dimensions mark a Tatva AI-estimate wall " est." and a calibrated wall without (DS-062)', () => {
    let p = applyPlanCommand(createBlankPlan('Dims'), {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 5_000,
      h_mm: 3_000,
      name: 'Hall',
      room_type: 'living',
    });
    // The top wall (y 0) is an AI estimate; every other wall is calibrated.
    const top = p.walls.find((w) =>
      [w.a, w.b].every((id) => p.nodes.find((n) => n.id === id)!.y_mm === 0),
    )!;
    p = {
      ...p,
      walls: p.walls.map((w) => ({
        ...w,
        length: { ...w.length, source: w.id === top.id ? 'ai_estimate' : 'calibrated' },
      })),
    };
    const texts = planDxf(p)
      .split('\n')
      .reduce<string[]>(
        (acc, line, i, all) => (line === '1' && i % 2 === 0 ? [...acc, all[i + 1]!] : acc),
        [],
      );
    expect(texts).toContain('5000 est.');
    expect(texts).toContain('5000');
    expect(texts).toContain('3000');
    expect(texts).not.toContain('3000 est.');
    // The room's own width and depth rest on the AI-estimate wall too.
    expect(texts.filter((t) => t.endsWith(' est.')).length).toBeGreaterThanOrEqual(3);
  });

  it('3D boxes leave gaps at openings', () => {
    const boxes = wallBoxes(s);
    expect(boxes.some((b) => b.kind === 'lintel')).toBe(true);
    expect(boxes.some((b) => b.kind === 'glass')).toBe(true);
  });
});

describe('Vastu zones (preference only)', () => {
  it('maps quarters by the facing', () => {
    // Top faces north: top-right is north-east.
    expect(compassZone('north', 0.9, 0.1)).toBe('ne');
    // Top faces east: top-left is north-east.
    expect(compassZone('east', 0.1, 0.1)).toBe('ne');
    expect(compassZone('south', 0.9, 0.1)).toBe('sw');
  });

  it('gives Vastu findings only when asked and the facing is set', () => {
    const r1 = generatePlans({ ...DEFAULT_BRIEF, vastu: true, facing: null });
    if (!r1.ok) throw new Error('no plan');
    expect(validatePlan(r1.variants[0]!.scene).some((f) => f.basis === 'preference')).toBe(false);
    const r2 = generatePlans({ ...DEFAULT_BRIEF, vastu: true, facing: 'east', extras: ['pooja'] });
    if (!r2.ok) throw new Error('no plan');
    const all = r2.variants.flatMap((v) => validatePlan(v.scene));
    expect(all.filter((f) => f.basis === 'preference').every((f) => f.severity === 'info')).toBe(
      true,
    );
  });
});

describe('detectWalls (experimental, deterministic)', () => {
  it('finds the four walls of a drawn box with high confidence', () => {
    const W = 200;
    const H = 150;
    const data = new Uint8Array(W * H).fill(255);
    const ink = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data[y * W + x] = 0;
    };
    ink(20, 20, 180, 26);
    ink(20, 124, 180, 130);
    ink(20, 20, 26, 130);
    ink(174, 20, 180, 130);
    // A thin dimension line that must be ignored.
    ink(20, 140, 180, 141);
    const walls = joinWallEnds(detectWalls({ width: W, height: H, data }), 8);
    expect(walls).toHaveLength(4);
    expect(walls.every((w) => w.confidence > 0.7)).toBe(true);
  });
});

describe('performance', () => {
  it('analyses and checks a 4BHK in well under 50 ms', () => {
    const res = generatePlans({
      ...DEFAULT_BRIEF,
      bedrooms: 4,
      bathrooms: 4,
      plot_width_mm: 12_000,
      plot_depth_mm: 15_000,
    });
    if (!res.ok) throw new Error('no plan');
    const s = res.variants[0]!.scene;
    const t0 = performance.now();
    for (let i = 0; i < 10; i++) validatePlan(s, analysePlan(s));
    expect((performance.now() - t0) / 10).toBeLessThan(50);
  });
});

describe('unscaled images keep estimates (DS-002-A)', () => {
  const underlay = (calibrated: boolean) => ({
    file_name: 'plan.png',
    width_px: 1_000,
    height_px: 800,
    mm_per_px: 10,
    calibrated,
    opacity: 0.5,
  });
  const withImage = (calibrated: boolean) =>
    applyPlanCommand(createBlankPlan('Traced'), {
      type: 'set_underlay',
      underlay: underlay(calibrated),
    });
  const found = (calibrated: boolean) =>
    applyPlanCommand(withImage(calibrated), {
      type: 'add_wall',
      a: { x: 0, y: 0 },
      b: { x: 4_000, y: 0 },
      source: 'extracted',
      confidence: 0.8,
    });
  const traceBox = (calibrated: boolean) => {
    const p = withImage(calibrated);
    return applyPlanCommand(p, {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 3_000,
      name: 'Bedroom',
      room_type: 'bedroom',
      source: tracedSource(p),
    });
  };

  it('confirm_extracted on an image with no scale gives ai_estimate, never user', () => {
    const p = applyPlanCommand(found(false), { type: 'confirm_extracted', ids: ['w1'] });
    expect(p.walls[0]!.length.source).toBe('ai_estimate');
    expect(p.walls[0]!.length.confidence).toBeNull();
    expect(isUnscaledEstimate(p.walls[0]!.length)).toBe(true);
  });

  it('confirm_extracted on a scaled image gives calibrated', () => {
    const p = applyPlanCommand(found(true), { type: 'confirm_extracted', ids: ['w1'] });
    expect(p.walls[0]!.length.source).toBe('calibrated');
  });

  it('drawing over an image with no scale gives ai_estimate; on a blank plan it gives user', () => {
    expect(tracedSource(createBlankPlan('x'))).toBe('user');
    expect(tracedSource(withImage(true))).toBe('calibrated');
    const traced = traceBox(false);
    expect(traced.walls.length).toBe(4);
    expect(traced.walls.every((w) => w.length.source === 'ai_estimate')).toBe(true);
    expect(traced.walls.every((w) => w.length.note === UNSCALED_TRACED_NOTE)).toBe(true);
    expect(box().walls.every((w) => w.length.source === 'user')).toBe(true);
  });

  it('dragging a traced wall on an image with no scale keeps it an estimate', () => {
    const p = traceBox(false);
    const n = p.nodes[0]!;
    const moved = applyPlanCommand(p, {
      type: 'move_node',
      id: n.id,
      x_mm: n.x_mm - 200,
      y_mm: n.y_mm,
    });
    expect(moved.walls.some((w) => w.length.source === 'user')).toBe(false);
  });

  it('the ladder stops before geometry validated, with the scale reason', () => {
    const p = traceBox(false);
    const steps = statusLadder(p, validatePlan(p), null);
    const geo = steps.find((s) => s.step === 'geometry_validated')!;
    expect(geo.reached).toBe(false);
    expect(geo.reason).toBe('Set the scale to measure traced walls.');
    expect(currentStatus(steps)).not.toBe('geometry_validated');
  });

  it('setting the scale upgrades traced and checked walls to calibrated; found walls stay found', () => {
    let p = traceBox(false);
    p = applyPlanCommand(p, {
      type: 'add_wall',
      a: { x: 0, y: 5_000 },
      b: { x: 4_000, y: 5_000 },
      source: 'extracted',
      confidence: 0.7,
    });
    const foundId = p.walls.at(-1)!.id;
    p = applyPlanCommand(p, {
      type: 'add_wall',
      a: { x: 0, y: 7_000 },
      b: { x: 4_000, y: 7_000 },
      source: 'extracted',
      confidence: 0.7,
    });
    const checkedId = p.walls.at(-1)!.id;
    p = applyPlanCommand(p, { type: 'confirm_extracted', ids: [checkedId] });
    const after = applyPlanCommand(p, { type: 'calibrate_underlay', factor: 2 });
    expect(levelUnderlay(after)!.calibrated).toBe(true);
    expect(levelUnderlay(after)!.mm_per_px).toBe(20);
    const byId = new Map(after.walls.map((w) => [w.id, w]));
    expect(byId.get(foundId)!.length.source).toBe('extracted');
    expect(byId.get(checkedId)!.length.source).toBe('calibrated');
    for (const w of after.walls.filter((x) => x.id !== foundId && x.id !== checkedId))
      expect(w.length.source).toBe('calibrated');
    const width = analysePlan(after).walls.get(after.walls[0]!.id)!.length_mm;
    expect(width).toBe(8_000);
    expect(() =>
      applyPlanCommand(createBlankPlan('x'), { type: 'calibrate_underlay', factor: 2 }),
    ).toThrow();
  });

  it('the SVG escapes single quotes in room names', () => {
    const p = applyPlanCommand(box(), {
      type: 'update_room',
      id: box().rooms[0]!.id,
      name: "Ma's room",
    });
    const svg = planSvg(p);
    expect(svg).toContain('Ma&#39;s room');
    expect(svg).not.toContain("Ma's room");
  });
});
