import { describe, expect, it } from 'vitest';
import { guardWorkspaceReply } from './turn-guard';

describe('guardWorkspaceReply (ARD 10)', () => {
  it('passes a plain plan', () => {
    expect(guardWorkspaceReply('I will change only the floor and keep the bed.').ok).toBe(true);
  });
  it.each([
    ['The room is about 3 metres wide.', 'measurement'],
    ["Make the sofa 6' long.", 'measurement'],
    ['That costs Rs 4,000.', 'money'],
    ['You could try Asian Paints for this.', 'brand'],
    ['This loft is structurally safe for storage.', 'certification'],
    ['The new shelf is safe to build.', 'certification'],
    ['I have changed the floor to oak.', 'done_claim'],
    ['Here is your new version.', 'done_claim'],
    ['I can open it in 3D for you.', 'three_d'],
    ['You can buy this sofa online.', 'shopping'],
    ['Call Mr. Sharma for the work.', 'professional'],
    ['I will make 7 designs.', 'number'],
  ])('blocks %s', (text, reason) => {
    const r = guardWorkspaceReply(text, { allowedNumbers: [3] });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe(reason);
  });
  it('passes honest safety words (AI3-02)', () => {
    expect(guardWorkspaceReply('Warm white is a safe colour choice here.').ok).toBe(true);
    expect(guardWorkspaceReply('Ask a certified electrician before moving the light.').ok).toBe(
      true,
    );
  });
  it('allows numbers from the settings', () => {
    expect(
      guardWorkspaceReply('I will make 3 designs for version 4.', { allowedNumbers: [3, 4] }).ok,
    ).toBe(true);
  });
});
