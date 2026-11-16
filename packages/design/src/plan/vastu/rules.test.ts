import { describe, expect, it } from 'vitest';
import { VASTU_RULE_SETS } from '../india/vastu';
import { vastuRuleCatalogue } from '../rule-catalogue';
import {
  activeVastuRules,
  CANDIDATE_VASTU_RULES,
  canonicalVastuId,
  DEFAULT_VASTU_RULES,
  LEGACY_VASTU_IDS,
  datedPopularSources,
  isDatedPopularSource,
  proposedVastuRules,
  SD13_A_REVIEW,
  SD13_A_TRADITION,
  vastuRuleById,
  vastuSettingsFromBrief,
} from './rules';
import { isVastuAvoidRule, ZONES } from './types';
import { vastuBannedIn } from '../india/vastu';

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
    // BF-195 (D-BF-1951): the kitchen also matches in the north-west (three dated guides);
    // the master bedroom and pooja room keep their single zone.
    expect(DEFAULT_VASTU_RULES.map((r) => r.direction)).toEqual([['se', 'nw'], ['sw'], ['ne']]);
  });

  it('maps the legacy ids (D-BF-1907, D-BF-1911)', () => {
    expect(LEGACY_VASTU_IDS).toEqual({
      'PL-VASTU-01': 'VR-ROOM-05',
      'PL-VASTU-02': 'VR-ROOM-02',
      'PL-VASTU-03': 'VR-ROOM-07',
    });
    expect(canonicalVastuId('PL-VASTU-02')).toBe('VR-ROOM-02');
    expect(canonicalVastuId('VR-ROOM-02')).toBe('VR-ROOM-02');
    expect(vastuRuleById('PL-VASTU-01')?.direction).toEqual(['se', 'nw']);
    expect(vastuRuleById('VR-NONE-01')).toBeNull();
  });

  it('activates exactly the three default rules while decided_source is null', () => {
    const open = { decided_source: null };
    expect(activeVastuRules(FOLLOW, open).map((r) => r.id)).toEqual([
      'VR-ROOM-05',
      'VR-ROOM-02',
      'VR-ROOM-07',
    ]);
    expect(activeVastuRules({ vastu_mode: 'practical' }, open)).toHaveLength(3);
    expect(activeVastuRules({ vastu_mode: 'off' })).toEqual([]);
    expect(activeVastuRules({ vastu_mode: 'unknown' })).toEqual([]);
    expect(activeVastuRules(null)).toEqual([]);
    expect(activeVastuRules(FOLLOW, 'no-such-set')).toEqual([]);
  });

  it('narrows the three defaults by vastu_preferences, old and new ids, ignoring unknown ids', () => {
    const open = { decided_source: null };
    expect(
      activeVastuRules({ ...FOLLOW, vastu_preferences: ['PL-VASTU-03', 'PL-VASTU-99'] }, open).map(
        (r) => r.id,
      ),
    ).toEqual(['VR-ROOM-07']);
    expect(
      activeVastuRules({ ...FOLLOW, vastu_preferences: ['VR-ROOM-02', 'VR-ROOM-01'] }, open).map(
        (r) => r.id,
      ),
    ).toEqual(['VR-ROOM-02']);
    expect(activeVastuRules({ ...FOLLOW, vastu_preferences: [] }, open)).toEqual([]);
    // BF-195 (D-BF-1953): with SD-13 decided the option A rules follow the switch as one set.
    const all = activeVastuRules(FOLLOW).map((r) => r.id);
    const some = activeVastuRules({ ...FOLLOW, vastu_preferences: ['PL-VASTU-03'] }).map(
      (r) => r.id,
    );
    expect(some).toEqual(all.filter((id) => id !== 'VR-ROOM-05' && id !== 'VR-ROOM-02'));
  });

  it('never activates an unverified rule; another tradition takes its own candidates only', () => {
    const decided = { decided_source: 'sd13-a-popular-practice' };
    const raw = activeVastuRules(FOLLOW, decided, CANDIDATE_VASTU_RULES);
    expect(raw.length).toBe(42);
    expect(raw.every((r) => r.verified)).toBe(true);
    for (const id of ['VR-ENT-05', 'VR-ROOM-13', 'VR-WATER-05'])
      expect(raw.some((r) => r.id === id)).toBe(false);
    expect(activeVastuRules(FOLLOW, { decided_source: 'other' })).toHaveLength(3);
  });

  it('lists the candidates left off as proposed, not in use', () => {
    const proposed = proposedVastuRules();
    expect(proposed).toHaveLength(15);
    expect(proposed.some((r) => DEFAULT_VASTU_RULES.some((d) => d.id === r.id))).toBe(false);
    const cat = vastuRuleCatalogue();
    expect(cat.filter((e) => e.status === 'active')).toHaveLength(30);
    expect(
      cat
        .filter((e) => e.status === 'active')
        .slice(0, 3)
        .map((e) => e.id),
    ).toEqual(['VR-ROOM-05', 'VR-ROOM-02', 'VR-ROOM-07']);
    expect(cat.filter((e) => e.status === 'proposed')).toHaveLength(15);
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

describe('BF-195 SD-13 option A switched on', () => {
  const on = activeVastuRules(FOLLOW);
  const OFF = [
    'VR-SITE-01',
    'VR-SITE-03',
    'VR-SITE-04',
    'VR-SITE-05',
    'VR-ENT-02',
    'VR-ENT-03',
    'VR-ENT-05',
    'VR-ENT-06',
    'VR-ROOM-03',
    'VR-ROOM-10',
    'VR-ROOM-12',
    'VR-ROOM-13',
    'VR-WATER-01',
    'VR-WATER-05',
    'VR-STAIR-01',
  ];

  it('the default set is option A (D-BF-1950)', () => {
    expect(VASTU_RULE_SETS.default!.decided_source).toBe(SD13_A_TRADITION);
    expect(VASTU_RULE_SETS.default!.label).toBe('Popular practice from dated guides');
  });

  it('counts the active rules: 30, the three defaults first; 15 off, each with a reason', () => {
    expect(on).toHaveLength(30);
    expect(on.slice(0, 3).map((r) => r.id)).toEqual(['VR-ROOM-05', 'VR-ROOM-02', 'VR-ROOM-07']);
    expect(new Set(on.map((r) => r.id)).size).toBe(30);
    expect(SD13_A_REVIEW).toHaveLength(45);
    expect(SD13_A_REVIEW.map((r) => r.id)).toEqual(CANDIDATE_VASTU_RULES.map((r) => r.id));
    expect(SD13_A_REVIEW.filter((r) => !r.on).map((r) => r.id)).toEqual(OFF);
    for (const r of SD13_A_REVIEW) expect(r.reason.length, r.id).toBeGreaterThan(10);
    expect(proposedVastuRules().map((r) => r.id)).toEqual(OFF);
    expect(on.some((r) => OFF.includes(r.id))).toBe(false);
  });

  it('every active rule has two or more dated popular sources (2021 or later) with locators', () => {
    for (const r of on) {
      const dated = datedPopularSources(r);
      expect(dated.length, r.id).toBeGreaterThanOrEqual(2);
      for (const s of dated) {
        expect(s.locator.length, r.id).toBeGreaterThan(0);
        expect(s.accessed_on, r.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
      expect(r.verified, r.id).toBe(true);
    }
    // Older texts and undated guides never count.
    expect(
      isDatedPopularSource({
        title: 'Manasara, tr. Prasanna Kumar Acharya (Manasara series)',
        edition_or_year: '1933 translation (wisdomlib web edition, updated 9 May 2025)',
        locator: 'x',
        accessed_on: '2026-11-14',
      }),
    ).toBe(false);
    expect(
      isDatedPopularSource({
        title: 'Vastu tips for plot selection, UltraTech Cement',
        edition_or_year: 'undated (read 14 Nov 2026)',
        locator: 'x',
        accessed_on: '2026-11-14',
      }),
    ).toBe(false);
  });

  it('the rules left off for one source really have fewer than two dated popular sources', () => {
    for (const id of [
      'VR-SITE-01',
      'VR-SITE-04',
      'VR-SITE-05',
      'VR-ENT-06',
      'VR-ROOM-10',
      'VR-WATER-01',
    ])
      expect(
        datedPopularSources(CANDIDATE_VASTU_RULES.find((r) => r.id === id)!).length,
        id,
      ).toBeLessThan(2);
  });

  it('no active rule text claims a guarantee or an outcome, and every rule stays a preference', () => {
    const CLAIM =
      /\bguarantee|\bpromise|\bcertif|\bwealth|\bprosper|\bhealth|\bluck|\bfortune|\bsuccess|\bhappiness|100\s*%/i;
    for (const r of on) {
      const texts = [
        r.description,
        r.recommendation,
        r.homeowner_text.satisfied,
        r.homeowner_text.not_satisfied,
        r.homeowner_text.not_evaluated,
        ...(r.notes ?? []),
      ];
      for (const t of texts) {
        expect(t, r.id).not.toMatch(CLAIM);
        expect(vastuBannedIn(t), `${r.id}: ${t}`).toEqual([]);
      }
      expect(['strongly_preferred', 'preferred', 'optional', 'context_dependent']).toContain(
        r.priority,
      );
    }
  });

  it('older texts that differ are notes, never a second rule (D-BF-1952)', () => {
    const notes = on.filter((r) => r.notes?.length);
    expect(notes.map((r) => r.id).sort()).toEqual(
      [
        'VR-INT-02',
        'VR-INT-08',
        'VR-ROOM-02',
        'VR-ROOM-05',
        'VR-ROOM-06',
        'VR-ROOM-07',
        'VR-ROOM-14',
      ].sort(),
    );
    for (const r of notes)
      for (const n of r.notes!) expect(n, r.id).toMatch(/^(Some older texts|The older texts)/);
    // One rule per id: no note became a rule.
    expect(new Set(on.map((r) => r.id)).size).toBe(on.length);
    // A zone that only an older text named is not matched (store room north-west).
    expect(vastuRuleById('VR-ROOM-14')!.direction).toEqual(['sw']);
    expect(vastuRuleById('VR-WATER-02')!.direction).toEqual(['sw', 'w']);
    expect(vastuRuleById('VR-ROOM-07')!.direction).toEqual(['ne']);
  });

  it('avoid rules are those that accept five or more zones (D-BF-1954)', () => {
    expect(on.filter(isVastuAvoidRule).map((r) => r.id)).toEqual([
      'VR-ENT-04',
      'VR-ROOM-06',
      'VR-ROOM-15',
      'VR-INT-07',
      'VR-STAIR-02',
    ]);
  });
});
