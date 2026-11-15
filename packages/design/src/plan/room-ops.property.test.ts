import type { Lock, PlanFinding, PlanScene } from '@tatva/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  APART_DOORS,
  APART_HOUSE,
  buildRoomHouse,
  TWIN_DOORS,
  TWIN_HOUSE,
} from './__fixtures__/room-plans';
import { regressionCases } from './benchmark/regression';
import { applyPlanCommands } from './commands';
import { runDesign, startDesignHistory } from './design-history';
import { generateHome } from './generate-home';
import { engineFindings, isHardFinding } from './hard-checks';
import { checkLocks, lockFromRef } from './locks';
import { fcOptions } from './robustness/arbitraries';
import { checkToolStep } from './tool-step';
import { validatePlan } from './validate';

/**
 * BF-071 property (section 15): a random valid plan from the fixtures plus a random room tool call
 * (random references, zones, sizes, quotes that may or may not be in the person's words) and random
 * locks either fails cleanly (the plan unchanged, a reason given) or keeps every hard check passing
 * that passed before and every lock satisfied, and applies as one undo step. Default 150 runs, seed
 * 7171 (`PLAN_FUZZ_RUNS`, `PLAN_FUZZ_SEED` raise or change them).
 */

const ROOM_OPS_PROPERTY_SEED = 7171;
const ROOM_OPS_PROPERTY_RUNS = 150;
const AT = '2026-11-15T10:00:00.000Z';

const generated = (() => {
  const out: PlanScene[] = [];
  for (const id of ['large-40x60-north', 'medium-30x50-east']) {
    const c = regressionCases().find((x) => x.id === id)!;
    const r = generateHome(c.brief, c.site, { strict: true });
    if (r.ok) out.push(r.options[0]!.scene);
  }
  return out;
})();

const FIXTURES: readonly PlanScene[] = [
  buildRoomHouse(),
  buildRoomHouse(TWIN_HOUSE, TWIN_DOORS),
  buildRoomHouse(APART_HOUSE, APART_DOORS),
  ...generated,
];

const TYPES = ['study', 'pooja', 'bedroom', 'bathroom', 'utility', 'store'] as const;
const ZONES = ['ne', 'se', 'sw', 'nw', 'centre'] as const;
const DIRS = ['north', 'east', 'south', 'west', 'front', 'back', 'left', 'right'] as const;
const SIDES = ['north', 'east', 'south', 'west', 'both'] as const;
const FEET = [1, 2, 3, 10, 12] as const;

interface Pick {
  plan: number;
  tool: number;
  room: number;
  other: number;
  refKind: number;
  type: number;
  zone: number;
  dir: number;
  side: number;
  feet: number;
  feet2: number;
  quoted: boolean;
  grow: boolean;
  open: boolean;
  cars: 1 | 2;
  lockRoom: number | null;
  lockSize: number | null;
}

const pickArb: fc.Arbitrary<Pick> = fc.record({
  plan: fc.nat(),
  tool: fc.nat(),
  room: fc.nat(),
  other: fc.nat(),
  refKind: fc.nat(),
  type: fc.nat(),
  zone: fc.nat(),
  dir: fc.nat(),
  side: fc.nat(),
  feet: fc.nat(),
  feet2: fc.nat(),
  quoted: fc.boolean(),
  grow: fc.boolean(),
  open: fc.boolean(),
  cars: fc.constantFrom(1 as const, 2 as const),
  lockRoom: fc.option(fc.nat(), { nil: null }),
  lockSize: fc.option(fc.nat(), { nil: null }),
});

function build(p: Pick): {
  plan: PlanScene;
  call: unknown;
  said: string;
  locks: Lock[];
  selection: string[];
} {
  const plan = FIXTURES[p.plan % FIXTURES.length]!;
  const room = plan.rooms[p.room % plan.rooms.length]!;
  const other = plan.rooms[p.other % plan.rooms.length]!;
  const ref = (r: typeof room) =>
    [{ id: r.id }, { name: r.name }, { type: r.type }, { selected: true as const }][p.refKind % 4]!;
  const ft = FEET[p.feet % FEET.length]!;
  const ft2 = FEET[p.feet2 % FEET.length]!;
  const len = (v: number) => ({ value: v, unit: 'ft' as const, quote: `${v} ft` });
  const words = p.quoted ? `by ${ft} ft and ${ft2} ft for 2 cars, a car` : 'please';
  const tools = [
    {
      name: 'add_room',
      args: {
        type: TYPES[p.type % TYPES.length],
        near: p.zone % 2 ? ZONES[p.zone % ZONES.length] : ref(other),
        ...(p.grow ? { size: { width: len(ft), depth: len(ft2) } } : {}),
      },
    },
    {
      name: 'remove_room',
      args: { room: ref(room), ...(p.grow ? { merge_into: ref(other) } : {}) },
    },
    {
      name: 'move_room',
      args: {
        room: ref(room),
        to: [
          ZONES[p.zone % ZONES.length],
          { next_to: ref(other) },
          { towards: DIRS[p.dir % DIRS.length] },
        ][p.side % 3],
      },
    },
    {
      name: 'resize_room_by',
      args: {
        room: ref(room),
        side: SIDES[p.side % SIDES.length],
        change: p.grow ? 'grow' : 'shrink',
        by: len(ft),
      },
    },
    { name: 'add_bathroom_to', args: { room: ref(room) } },
    { name: 'set_kitchen_open', args: { open: p.open, quote: 'the kitchen' } },
    { name: 'add_parking', args: { cars: p.cars, quote: p.cars === 2 ? '2 cars' : 'a car' } },
    {
      name: 'set_room_finish',
      args: {
        room: ref(room),
        surface: 'floor',
        material_id: p.open ? 'kota-stone' : 'paint-olive',
      },
    },
  ];
  const locks: Lock[] = [];
  for (const [n, size] of [
    [p.lockRoom, false],
    [p.lockSize, true],
  ] as const) {
    if (n === null) continue;
    const r = plan.rooms[n % plan.rooms.length]!;
    if (locks.some((l) => l.room_id === r.id)) continue;
    const made = lockFromRef(plan, { id: r.id }, null, {
      id: `lock-${locks.length + 1}`,
      created_at: AT,
      size_only: size,
    });
    if (made.ok) locks.push(made.lock);
  }
  return {
    plan,
    call: tools[p.tool % tools.length],
    said: `change the kitchen ${words}`,
    locks,
    selection: [room.id],
  };
}

const key = (f: PlanFinding) =>
  `${f.rule_id}|${[...f.element_ids].sort().join(',')}|${f.level_id ?? ''}`;
const hard = (plan: PlanScene) =>
  new Set([...validatePlan(plan), ...engineFindings(plan)].filter(isHardFinding).map(key));

describe('BF-071 room tools property', () => {
  it('a random tool call fails cleanly or keeps hard checks and locks', () => {
    let accepted = 0;
    let refused = 0;
    fc.assert(
      fc.property(pickArb, (p) => {
        const { plan, call, said, locks, selection } = build(p);
        const json = JSON.stringify(plan);
        const r = checkToolStep(call, plan, said, { locks, selection, confirm_measured: true });
        expect(JSON.stringify(plan)).toBe(json);
        if (!r.ok) {
          refused++;
          expect(r.detail.length).toBeGreaterThan(0);
          return;
        }
        accepted++;
        if (!r.commands.length) return;
        const after = applyPlanCommands(plan, r.commands);
        expect(JSON.stringify(after)).toBe(JSON.stringify(r.after));
        const before = hard(plan);
        for (const k of hard(after)) expect(before.has(k), k).toBe(true);
        expect(checkLocks(plan, after, locks)).toEqual([]);
        const h = runDesign(startDesignHistory(plan, locks), {
          commands: r.commands,
          lock_changes: [],
        });
        expect(h.ok).toBe(true);
      }),
      fcOptions(ROOM_OPS_PROPERTY_SEED, ROOM_OPS_PROPERTY_RUNS),
    );
    // Not vacuous: some calls apply and some are refused (counts in records/BF-071.md).
    expect(accepted).toBeGreaterThan(0);
    expect(refused).toBeGreaterThan(0);
  }, 120_000);
});
