import { PlanScene, PlanToolCall } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { threeKindsPlan, VERIFIED_BED } from '../__fixtures__/catalogue-plans';
import { bedroomPlan, piece } from '../__fixtures__/furniture-plans';
import { planBoq } from '../boq';
import { planDxf } from '../dxf';
import { validatePlan } from '../validate';
import { furnitureBoxes, NO_MODEL_LINE } from './boxes';
import { furnitureProblems } from './clearance';
import { FURNITURE_BADGES, furnitureBadge, furnitureKind } from './kinds';
import { furnitureToolCommands } from './tool-ops';

const ALL_BADGES = Object.values(FURNITURE_BADGES);

describe('four kinds kept apart (BF-092, D-BF-0922)', () => {
  it('every item has exactly one kind badge', () => {
    const p = threeKindsPlan();
    const badges = p.furniture.map((f) => furnitureBadge(f));
    expect(badges).toEqual(['Verified product', 'Generic, not a real product', 'Your own item']);
    for (const f of p.furniture) {
      const shown = ALL_BADGES.filter((b) => b === furnitureBadge(f));
      expect(shown).toHaveLength(1);
    }
    // Demo templates are not products; a catalogue size the server could not confirm is "own".
    const demo = {
      ...piece('bed_double', 'd1', 0, 0),
      item: { kind: 'demo_template', ref: 'bed-queen-panel', variant_ref: null, label: 'Demo bed' },
    } as const;
    expect(furnitureKind(demo)).toBe('generic');
    const bed = p.furniture.find((f) => f.id === 'f-bed')!;
    expect(furnitureKind({ ...bed, size: { ...bed.size, source: 'user' } })).toBe('own');
    expect(furnitureKind({ ...bed, size: { ...bed.size, source: 'demo_template' } })).toBe(
      'generic',
    );
  });

  it('cross-check: parse, 2D drawing, 3D boxes, quantities and checks with all three kinds', () => {
    const p = threeKindsPlan();
    expect(PlanScene.parse(p).furniture).toHaveLength(3);
    const bed = p.furniture.find((f) => f.id === 'f-bed')!;
    expect(bed.size).toMatchObject({
      width_mm: 1_620,
      depth_mm: 2_100,
      source: 'catalogue_listed',
    });
    expect(bed.item).toMatchObject({ kind: 'catalogue', variant_ref: VERIFIED_BED.catalogue_id });
    // 2D: the drawing export carries every piece.
    const dxf = planDxf(p);
    expect(typeof dxf === 'string' ? dxf : JSON.stringify(dxf)).toMatch(/FURN/i);
    // 3D: true-size boxes; the verified product says it has no model yet.
    const boxes = furnitureBoxes(p);
    expect(boxes.map((b) => [b.kind, b.height_mm, b.model_line])).toEqual([
      ['verified', 900, NO_MODEL_LINE],
      ['generic', expect.any(Number), null],
      ['own', 900, null],
    ]);
    // Quantities: one line per piece, named by kind, no price.
    const boq = planBoq(p, { generated_at: '2026-11-16T10:00:00.000Z' });
    const text = JSON.stringify(boq);
    expect(text).toContain('Example Maker Panel bed (Verified product)');
    expect(text).toContain('(Generic)');
    expect(text).toContain('My old chest (Your own item)');
    const furnitureLines = JSON.stringify(
      boq.rooms.flatMap((r) => r.lines).filter((l) => l.category === 'furniture'),
    );
    expect(furnitureLines).not.toMatch(/₹|\bRs\b|INR|price|amount/i);
    // Checks: the same furniture rules run on every kind.
    expect(() => validatePlan(p)).not.toThrow();
    expect(Array.isArray(furnitureProblems(p))).toBe(true);
  });

  it('a tool step shows the badges of what it adds, each once', () => {
    const p = bedroomPlan();
    const call = PlanToolCall.parse({
      name: 'place_furniture',
      args: { item: { catalogue_id: VERIFIED_BED.catalogue_id }, room: { id: p.rooms[0]!.id } },
    }) as Extract<PlanToolCall, { name: 'place_furniture' }>;
    const r = furnitureToolCommands(call, p, 'add the panel bed', { catalogue: [VERIFIED_BED] });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.pieces.filter((l) => ALL_BADGES.includes(l))).toEqual(['Verified product']);
    }
  });
});
