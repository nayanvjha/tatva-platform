import { describe, expect, it } from 'vitest';
import { vastuWordingOk } from '../india';
import {
  alternativeCost,
  type ConflictCandidate,
  type ConflictRuleResult,
  VASTU_MAX_CONFLICTS,
  vastuConflicts,
  vastuSummarySentence,
} from './conflicts';

const SQFT = 92_903.04;
const pooja: ConflictRuleResult = {
  rule_id: 'VR-ROOM-07',
  element: 'pooja',
  priority: 'preferred',
  status: 'does_not_match',
  zone: 'e',
  direction: ['ne'],
  room_id: 'pooja',
  room_name: 'Pooja',
};
const rooms = [
  { id: 'pooja', name: 'Pooja' },
  { id: 'living', name: 'Living room' },
  { id: 'bed2', name: 'Bedroom 2' },
];
const areas = (living: number, bed2: number) =>
  new Map([
    ['pooja', 2 * 1_000_000],
    ['living', living],
    ['bed2', bed2],
  ]);
const chosen = { areas: areas(20_000_000, 11_000_000), score: 84 };

describe('BF-192 Vastu conflicts', () => {
  it('a pooja that cannot sit north-east because of a minimum size gives a hard_check conflict with a computed alternative', () => {
    const seen: ConflictCandidate[] = [
      // The best layout with the pooja in the north-east left a bedroom below its minimum.
      {
        statuses: { 'VR-ROOM-07': 'matches' },
        areas: areas(20_000_000, 8_000_000),
        score: 86,
        removed_by: ['RM-02'],
      },
      // A lower-scoring one keeps every minimum; the living room is smaller.
      {
        statuses: { 'VR-ROOM-07': 'matches' },
        areas: areas(20_000_000 - 8 * SQFT, 11_000_000),
        score: 80,
      },
    ];
    const [c] = vastuConflicts({ results: [pooja], chosen, seen, rooms, units: 'imperial' });
    expect(c!.reason_code).toBe('hard_check:RM-02');
    expect(c!.text).toBe(
      'Pooja room in the north-east. We kept it in the east because a layout with it in the north-east would leave a room below the smallest allowed size.',
    );
    expect(c!.alternatives).toEqual([
      {
        label: 'Move the pooja room to the north-east',
        cost: 'the living room gets 8 sq ft smaller',
      },
    ]);
    expect(vastuWordingOk(c!.text)).toBe(true);
  });

  it('a locked room gives a lock conflict with no alternative', () => {
    const [c] = vastuConflicts({
      results: [pooja],
      chosen,
      seen: [
        { statuses: { 'VR-ROOM-07': 'matches' }, areas: areas(19_000_000, 11_000_000), score: 83 },
      ],
      rooms,
      units: 'metric',
      locks: [{ lock_id: 'lk1', room_ids: ['pooja'] }],
    });
    expect(c!.reason_code).toBe('lock:lk1');
    expect(c!.alternatives).toEqual([]);
    expect(c!.text).toContain('because you locked the pooja room where it is');
  });

  it('size_loss and no_space; at most three, highest priority first; matches give none', () => {
    const kitchen: ConflictRuleResult = {
      ...pooja,
      rule_id: 'VR-ROOM-05',
      element: 'kitchen',
      priority: 'strongly_preferred',
      zone: 'w',
      direction: ['se'],
      room_id: 'kitchen',
    };
    const master: ConflictRuleResult = {
      ...pooja,
      rule_id: 'VR-ROOM-02',
      element: 'master_bedroom',
      priority: 'optional',
      zone: 'nw',
      direction: ['sw'],
      room_id: 'bed1',
      status: 'partly_matches',
    };
    const ok: ConflictRuleResult = { ...pooja, rule_id: 'X', status: 'matches' };
    const out = vastuConflicts({
      results: [master, pooja, ok, kitchen],
      chosen,
      seen: [
        { statuses: { 'VR-ROOM-05': 'matches' }, areas: areas(20_000_000, 10_000_000), score: 82 },
      ],
      rooms,
      units: 'imperial',
    });
    expect(out.map((c) => c.rule_id)).toEqual(['VR-ROOM-05', 'VR-ROOM-07', 'VR-ROOM-02']);
    expect(out.length).toBeLessThanOrEqual(VASTU_MAX_CONFLICTS);
    expect(out[0]!.reason_code).toBe('size_loss');
    expect(out[0]!.alternatives[0]!.cost).toBe(
      `the bedroom 2 gets ${Math.round(1_000_000 / SQFT)} sq ft smaller`,
    );
    expect(out[1]!.reason_code).toBe('no_space');
    for (const c of out) expect(vastuWordingOk(c.text)).toBe(true);
  });

  it('the cost falls back to the score, in the person units', () => {
    const alt = { statuses: {}, areas: areas(20_000_000, 11_000_000), score: 81 };
    expect(alternativeCost(chosen, alt, rooms, 'pooja', 'imperial')).toBe(
      'the layout scores 3 points lower',
    );
    const alt2 = { ...alt, areas: areas(18_000_000, 11_000_000) };
    expect(alternativeCost(chosen, alt2, rooms, 'pooja', 'metric')).toBe(
      'the living room gets 2.0 sq m smaller',
    );
  });

  it('the summary sentence names matched rooms first, then each one that is not', () => {
    const s = vastuSummarySentence([
      { ...pooja, status: 'matches', zone: 'ne' },
      {
        ...pooja,
        rule_id: 'k',
        element: 'kitchen',
        status: 'matches',
        zone: 'se',
        direction: ['se'],
      },
      {
        ...pooja,
        rule_id: 'm',
        element: 'master_bedroom',
        status: 'does_not_match',
        zone: 'w',
        direction: ['sw'],
      },
    ]);
    expect(s).toBe(
      'Pooja room in the north-east, kitchen in the south-east. Master bedroom is in the west, not the south-west.',
    );
    expect(vastuWordingOk(s!)).toBe(true);
    expect(vastuSummarySentence([{ ...pooja, status: 'not_evaluated', zone: null }])).toBeNull();
  });
});
