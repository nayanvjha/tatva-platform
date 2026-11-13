import { describe, expect, it } from 'vitest';
import {
  VASTU_BANNED_WORDS,
  VASTU_FACING_NOTE,
  VASTU_PREFERENCE_NOTE,
  VASTU_PREFERENCES,
  VASTU_SOURCE,
  vastuBannedIn,
  vastuWordingOk,
} from '../india/vastu';
import { PLAN_RULE_CATALOGUE } from '../rule-catalogue';
import { ALL_MATCH, room, vastuPlan } from './__fixtures__/plans';
import { evaluateVastu } from './evaluate';
import { CANDIDATE_VASTU_RULES, DEFAULT_VASTU_RULES } from './rules';
import * as words from './words';

describe('BF-191 Vastu word guard', () => {
  it('catches the extended words, "100%" and multi-word entries included', () => {
    for (const w of ['100%', 'compliant', 'guaranteed', 'dosh', 'bad luck', 'violation', 'must'])
      expect(VASTU_BANNED_WORDS).toContain(w);
    expect(vastuWordingOk('A 100% Vastu home')).toBe(false);
    expect(vastuWordingOk('100% Vastu')).toBe(false);
    expect(vastuWordingOk('This brings bad luck')).toBe(false);
    expect(vastuWordingOk('This brings Bad  Luck.')).toBe(false);
    expect(vastuWordingOk('bad-luck corner')).toBe(false);
    expect(vastuWordingOk('Vastu compliant')).toBe(false);
    expect(vastuWordingOk('A non-compliant room')).toBe(false);
    expect(vastuWordingOk('Vastu dosh')).toBe(false);
    expect(vastuWordingOk('Results guaranteed')).toBe(false);
    expect(vastuWordingOk('This is required')).toBe(false);
    expect(vastuBannedIn('100% compliant')).toEqual(['100%', 'compliant']);
    // Whole words only: these pass.
    expect(vastuWordingOk('A 1000 mm wide room, 50% of the plot')).toBe(true);
    expect(vastuWordingOk('Mustard walls; a lucky guess; a badge')).toBe(true);
  });

  it('every homeowner text, engine message and note passes', () => {
    const texts: string[] = [VASTU_SOURCE, VASTU_FACING_NOTE, VASTU_PREFERENCE_NOTE];
    for (const p of VASTU_PREFERENCES) texts.push(p.text);
    for (const r of [...DEFAULT_VASTU_RULES, ...CANDIDATE_VASTU_RULES])
      texts.push(
        r.description,
        r.homeowner_text.satisfied,
        r.homeowner_text.not_satisfied,
        r.homeowner_text.not_evaluated,
      );
    for (const v of Object.values(words)) {
      if (typeof v === 'string') texts.push(v);
      else if (v && typeof v === 'object')
        texts.push(...Object.values(v as Record<string, string>));
    }
    for (const e of Object.keys(words.ELEMENT_WORDS))
      texts.push(
        words.vastuMissingElementText(words.elementWords(e)),
        words.vastuNotModelledText(words.elementWords(e)),
        words.vastuRoomNotClosedText(words.elementWords(e)),
        words.vastuPartlyText(e, ['se', 'nw']),
      );
    texts.push(words.zoneListWords(['n', 'e', 'ne']));
    for (const id of ['VR-ROOM-05', 'VR-ROOM-02', 'VR-ROOM-07'])
      texts.push(
        PLAN_RULE_CATALOGUE[id]!.title,
        PLAN_RULE_CATALOGUE[id]!.what_it_checks,
        PLAN_RULE_CATALOGUE[id]!.why_it_matters,
      );
    for (const plan of [
      vastuPlan(ALL_MATCH),
      vastuPlan([room('Kitchen', 'kitchen', 'nw'), room('Pooja', 'pooja', 's')], {
        facing: 'east',
      }),
      vastuPlan([room('Kitchen', 'kitchen', 'se', 4_000)], { facing: null }),
    ])
      for (const mode of ['follow', 'off'] as const) {
        const r = evaluateVastu(plan, { vastu_mode: mode });
        if (r.assumed_text) texts.push(r.assumed_text);
        for (const x of r.results) texts.push(x.text);
      }
    expect(texts.length).toBeGreaterThan(200);
    for (const t of texts) expect(vastuBannedIn(t), t).toEqual([]);
  });

  it('the no-direction text is the spec wording', () => {
    expect(words.VASTU_NO_DIRECTION_TEXT).toBe(
      'Not evaluated: Tatva does not know which way your plot faces or where north is. Tatva never guesses.',
    );
    expect(words.VASTU_PROPOSED_TEXT).toBe('Proposed, not yet in use.');
  });
});
