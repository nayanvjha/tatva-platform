import { describe, expect, it } from 'vitest';
import { analysePlan } from './analyse';
import { applyLevelCommand } from './levels';
import { blank, rect } from './fixtures/wet-plans';
import { wetClusterFindings, wetClusters, wetStackFindings } from './wet';
import { analyseLevels } from './levels';

describe('DS-052 wet clusters (PL-WET-01, PL-WET-02)', () => {
  it('groups two bathrooms back to back and names their shared wall', () => {
    let p = rect(blank(), 0, 0, 2_000, 2_400, 'Bathroom 1', 'bathroom');
    p = rect(p, 2_000, 0, 2_000, 2_400, 'Bathroom 2', 'bathroom');
    const an = analysePlan(p);
    const c = wetClusters(p, an);
    expect(c.clusters).toHaveLength(1);
    expect(c.shared).toHaveLength(1);
    expect(c.shared[0]!.length_mm).toBe(2_400);
    const f = wetClusterFindings(p, an);
    expect(f.map((x) => x.rule_id)).toEqual(['PL-WET-02']);
    expect(f[0]!.severity).toBe('info');
    expect(f[0]!.element_ids).toEqual([c.shared[0]!.wall_id]);
    expect(f[0]!.message).toMatch(/Bathroom 1 and Bathroom 2/);
  });

  it('warns on scattered wet rooms, one finding per lone room', () => {
    let p = rect(blank(), 0, 0, 2_000, 2_400, 'Bathroom 1', 'bathroom');
    p = rect(p, 2_000, 0, 4_000, 2_400, 'Bedroom', 'bedroom');
    p = rect(p, 6_000, 0, 2_400, 2_400, 'Kitchen', 'kitchen');
    const an = analysePlan(p);
    expect(wetClusters(p, an).clusters).toHaveLength(2);
    const f = wetClusterFindings(p, an);
    expect(f.map((x) => x.rule_id)).toEqual(['PL-WET-01', 'PL-WET-01']);
    expect(f.every((x) => x.severity === 'warning' && x.basis === 'assumption')).toBe(true);
    expect(f[0]!.source).toMatch(/^Tatva assumption/);
  });

  it('groups wet rooms one passage apart (within the cluster gap)', () => {
    let p = rect(blank(), 0, 0, 2_000, 2_400, 'Bathroom 1', 'bathroom');
    p = rect(p, 2_000, 0, 1_050, 2_400, 'Passage', 'other');
    p = rect(p, 3_050, 0, 2_400, 2_400, 'Kitchen', 'kitchen');
    const an = analysePlan(p);
    expect(wetClusters(p, an).clusters).toEqual([
      wetClusters(p, an)
        .rooms.map((g) => g.room.id)
        .sort(),
    ]);
    expect(wetClusterFindings(p, an)).toEqual([]);
  });

  it('gives no finding on a plan with one wet room', () => {
    let p = rect(blank(), 0, 0, 2_000, 2_400, 'Bathroom', 'bathroom');
    p = rect(p, 2_000, 0, 4_000, 3_000, 'Bedroom', 'bedroom');
    expect(wetClusterFindings(p, analysePlan(p))).toEqual([]);
  });

  it('skips rooms not closed by walls', () => {
    let p = rect(blank(), 0, 0, 2_000, 2_400, 'Bathroom 1', 'bathroom');
    p = rect(p, 8_000, 0, 2_000, 2_400, 'Bathroom 2', 'bathroom');
    // Open the second bathroom: remove one of its walls.
    const node = new Map(p.nodes.map((n) => [n.id, n]));
    const w = p.walls.find((x) => node.get(x.a)!.x_mm >= 8_000 && node.get(x.b)!.x_mm >= 8_000)!;
    p = { ...p, walls: p.walls.filter((x) => x.id !== w.id) };
    expect(wetClusterFindings(p, analysePlan(p))).toEqual([]);
  });
});

function twoFloors(upperType: 'bedroom' | 'bathroom') {
  let p = rect(
    blank(),
    0,
    0,
    3_000,
    3_000,
    'Ground room',
    upperType === 'bedroom' ? 'bedroom' : 'bathroom',
  );
  p = applyLevelCommand(p, { type: 'add_level', name: 'First floor', height_mm: 3_000, id: 'l2' });
  p = rect(p, 0, 0, 3_000, 3_000, 'Upper bathroom', 'bathroom', 'l2');
  return p;
}

describe('DS-052 wet stacking (PL-WET-03)', () => {
  it('warns on a bathroom over a bedroom, citing the Haryana clause', () => {
    const p = twoFloors('bedroom');
    const f = wetStackFindings(p, analyseLevels(p));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({
      rule_id: 'PL-WET-03',
      severity: 'warning',
      basis: 'regulation',
      level_id: 'l2',
    });
    expect(f[0]!.source).toMatch(/7\.4\(4\)\(i\)\(b\)/);
  });

  it('notes a bathroom stacked over a bathroom', () => {
    const p = twoFloors('bathroom');
    const f = wetStackFindings(p, analyseLevels(p));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ rule_id: 'PL-WET-03', severity: 'info' });
  });

  it('is skipped on a one-level plan', () => {
    const p = rect(blank(), 0, 0, 3_000, 3_000, 'Bathroom', 'bathroom');
    expect(wetStackFindings(p, analyseLevels(p))).toEqual([]);
  });
});
