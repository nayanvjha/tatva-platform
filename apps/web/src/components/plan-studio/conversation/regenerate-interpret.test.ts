import { describe, expect, it } from 'vitest';
import { HONESTY_LABELS } from '../honesty';
import { ruleInterpretNow, startRequirements } from './interpret';
import { labelFor } from './MessageList';

/**
 * BF-051 (item 8, item 9): with designs on screen, sentences for new designs are `regenerate`
 * commands with quotes, read by the rule-based reader and labelled "(not Tatva AI)"; "make the living
 * room bigger" is not a regenerate; before designs exist the same words are requirements.
 */
const ctx = { requirements: startRequirements(), designs: true };

describe('regenerate through the conversation reader', () => {
  it.each([
    ['show me another design', []],
    ['another option', []],
    ['dusra design dikhao', []],
    ['aur options', []],
    ['a more affordable option', ['lower_cost']],
    ['something cheaper', ['lower_cost']],
    ['kam kharche wala', ['lower_cost']],
    ['a design with a bigger living room', ['bigger_living']],
    ['more light', ['more_light']],
    ['more storage', ['more_storage']],
    ['more privacy for bedrooms', ['bedroom_privacy']],
    ['follow Vastu', ['vastu']],
  ])('"%s" is a regenerate command with %j', (text, prefer) => {
    const r = ruleInterpretNow(text, ctx);
    expect(r.kind).toBe('commands');
    if (r.kind !== 'commands') return;
    expect(r.reader).toBe('rule');
    expect(labelFor(r.reader)).toBe(HONESTY_LABELS.ruleReader);
    expect(labelFor(r.reader)).toBe("Understood by Tatva's rule-based reader (not Tatva AI)");
    const call = r.commands[r.commands.length - 1]!;
    expect(call.name).toBe('regenerate');
    if (call.name === 'regenerate') {
      expect(call.args.prefer).toEqual(prefer);
      expect(call.args.quote).toBe(text);
    }
    expect(r.summary).not.toMatch(/₹|\bRs\b|cheapest|\bAI\b/);
  });

  it('"keep the pooja room and show me others" is an add_lock then a regenerate', () => {
    const r = ruleInterpretNow('keep the pooja room and show me others', ctx);
    expect(r.kind === 'commands' && r.commands.map((c) => c.name)).toEqual([
      'add_lock',
      'regenerate',
    ]);
  });

  it('"make the living room bigger" is not understood, with the suggestion button', () => {
    expect(ruleInterpretNow('Make the living room bigger', ctx)).toEqual({
      kind: 'not_understood',
      reader: 'rule',
      suggestions: ['Show designs with a bigger living room'],
    });
  });

  it('before designs exist, the same words are requirements, not new designs', () => {
    const r = ruleInterpretNow('a design with a bigger living room', {
      requirements: startRequirements(),
    });
    expect(r.kind).not.toBe('commands');
  });
});
