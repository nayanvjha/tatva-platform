import { describe, expect, it } from 'vitest';
import { VASTU_RULE_SETS } from '../india/vastu';
import { vastuRuleCatalogue } from '../rule-catalogue';
import {
  activeVastuRules,
  CANDIDATE_VASTU_RULES,
  canonicalVastuId,
  DEFAULT_VASTU_RULES,
  LEGACY_VASTU_IDS,
  proposedVastuRules,
  vastuRuleById,
  vastuSettingsFromBrief,
} from './rules';
import { ZONES } from './types';

const FOLLOW = { vastu_mode: 'follow' as const };

describe('BF-191 Vastu rules as data', () => {
  it('loads the BF-190 table: 45 rules, 42 verified, unique ids', () => {
    expect(CANDIDATE_VASTU_RULES).toHaveLength(45);
    expect(CANDIDATE_VASTU_RULES.filter((r) => r.verified)).toHaveLength(42);
    expect(
      CANDIDATE_VASTU_RULES.filter((r) => !r.verified)
        .map((r) => r.id)
        .sort(),
    ).toEqual(['VR-ENT-05', 'VR-ROOM-13', 'VR-WATER-05']);
    const ids = CANDIDATE_VASTU_RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^VR-(SITE|ENT|ROOM|INT|WATER|STAIR|OPEN)-\d{2}$/);
    for (const r of CANDIDATE_VASTU_RULES)
      for (const z of r.direction ?? []) expect(ZONES, r.id).toContain(z);
  });

  it('keeps the default ids within the table, unique, each with sources', () => {
    const ids = DEFAULT_VASTU_RULES.map((r) => r.id);
    expect(ids).toEqual(['VR-ROOM-05', 'VR-ROOM-02', 'VR-ROOM-07']);
    for (const r of DEFAULT_VASTU_RULES) {
      expect(CANDIDATE_VASTU_RULES.some((c) => c.id === r.id)).toBe(true);
      expect(r.sources.length).toBeGreaterThanOrEqual(2);
      for (const s of r.sources) {
        expect(s.title.length).toBeGreaterThan(0);
        expect(s.edition_or_year.length).toBeGreaterThan(0);
        expect(s.locator.length).toBeGreaterThan(0);
      }
      expect(r.verified).toBe(true);
    }
    // The active zones stay the ones the three preferences always used.
    expect(DEFAULT_VASTU_RULES.map((r) => r.direction)).toEqual([['se'], ['sw'], ['ne']]);
  });

  it('maps the legacy ids (D-BF-1907, D-BF-1911)', () => {
    expect(LEGACY_VASTU_IDS).toEqual({
      'PL-VASTU-01': 'VR-ROOM-05',
      'PL-VASTU-02': 'VR-ROOM-02',
      'PL-VASTU-03': 'VR-ROOM-07',
    });
    expect(canonicalVastuId('PL-VASTU-02')).toBe('VR-ROOM-02');
    expect(canonicalVastuId('VR-ROOM-02')).toBe('VR-ROOM-02');
    expect(vastuRuleById('PL-VASTU-01')?.direction).toEqual(['se']);
    expect(vastuRuleById('VR-NONE-01')).toBeNull();
  });

  it('activates exactly the three default rules while decided_source is null (SD-13 open)', () => {
    expect(VASTU_RULE_SETS.default!.decided_source).toBeNull();
    expect(activeVastuRules(FOLLOW).map((r) => r.id)).toEqual([
      'VR-ROOM-05',
      'VR-ROOM-02',
      'VR-ROOM-07',
    ]);
    expect(activeVastuRules({ vastu_mode: 'practical' })).toHaveLength(3);
    expect(activeVastuRules({ vastu_mode: 'off' })).toEqual([]);
    expect(activeVastuRules({ vastu_mode: 'unknown' })).toEqual([]);
    expect(activeVastuRules(null)).toEqual([]);
    expect(activeVastuRules(FOLLOW, 'no-such-set')).toEqual([]);
  });

  it('narrows by vastu_preferences, old and new ids, ignoring unknown ids', () => {
    expect(
      activeVastuRules({ ...FOLLOW, vastu_preferences: ['PL-VASTU-03', 'PL-VASTU-99'] }).map(
        (r) => r.id,
      ),
    ).toEqual(['VR-ROOM-07']);
    expect(
      activeVastuRules({ ...FOLLOW, vastu_preferences: ['VR-ROOM-02', 'VR-ROOM-01'] }).map(
        (r) => r.id,
      ),
    ).toEqual(['VR-ROOM-02']);
    expect(activeVastuRules({ ...FOLLOW, vastu_preferences: [] })).toEqual([]);
  });

  it('never activates an unverified rule, even with a decided source', () => {
    const decided = { decided_source: 'sd13-a-popular-practice' };
    const on = activeVastuRules(FOLLOW, decided);
    expect(on.length).toBe(42);
    expect(on.every((r) => r.verified)).toBe(true);
    for (const id of ['VR-ENT-05', 'VR-ROOM-13', 'VR-WATER-05'])
      expect(on.some((r) => r.id === id)).toBe(false);
    // Another tradition's rules are not taken.
    expect(activeVastuRules(FOLLOW, { decided_source: 'other' })).toHaveLength(3);
  });

  it('lists the candidates as proposed, not in use', () => {
    const proposed = proposedVastuRules();
    expect(proposed).toHaveLength(42);
    expect(proposed.some((r) => DEFAULT_VASTU_RULES.some((d) => d.id === r.id))).toBe(false);
    const cat = vastuRuleCatalogue();
    expect(cat.filter((e) => e.status === 'active').map((e) => e.id)).toEqual([
      'VR-ROOM-05',
      'VR-ROOM-02',
      'VR-ROOM-07',
    ]);
    expect(cat.filter((e) => e.status === 'proposed')).toHaveLength(42);
    for (const e of cat) {
      expect(e.tradition_id.length).toBeGreaterThan(0);
      expect(e.source_lines.length).toBe(e.sources.length);
    }
  });

  it('reads a PS-1 brief as follow or off', () => {
    expect(vastuSettingsFromBrief({ vastu: true })).toEqual({
      vastu_mode: 'follow',
      vastu_preferences: undefined,
    });
    expect(vastuSettingsFromBrief({ vastu: false }).vastu_mode).toBe('off');
    expect(vastuSettingsFromBrief(null).vastu_mode).toBe('off');
  });
});
