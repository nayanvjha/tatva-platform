import { AiCapabilityLive } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { NTF } from './catalogue';

describe('NTF-67 AI run ready (MB-8-T20)', () => {
  it('carries generic text only: no image, no prompt, no output, no run id', () => {
    for (const capability of AiCapabilityLive.options) {
      const copy = NTF.aiRunReady(capability);
      expect(copy).toMatchObject({ code: 'NTF-67', group: 'updates', deepLink: '/ai/history' });
      expect(Object.keys(copy).sort()).toEqual(
        ['body', 'code', 'deepLink', 'group', 'priority', 'title'].sort(),
      );
      expect(copy.body).toBe('Open Tatva to see it.');
      expect(copy.title).toMatch(/is ready$/);
      expect(JSON.stringify(copy)).not.toMatch(
        /https?:|\.(?:png|jpe?g|webp)|[0-9a-f]{8}-[0-9a-f]{4}/i,
      );
    }
  });
});

describe('P14 account standing and report outcomes (7.1)', () => {
  const at = new Date('2026-10-28T06:30:00Z');
  const all = [
    NTF.reportOutcome('dismiss'),
    NTF.reportOutcome('hide'),
    NTF.warning('spam'),
    NTF.suspended('fake_identity'),
    NTF.reinstated(at),
    NTF.signedOutEverywhere(at),
    NTF.publishingSuspended('copyright_repeat'),
    NTF.publishingRestored(),
  ];

  it('uses the 11 and SRS wording', () => {
    expect(NTF.reportOutcome('dismiss').title).toBe(
      'Thank you for your report. We reviewed it and did not find a breach of our rules.',
    );
    expect(NTF.reportOutcome('warn').title).toBe(
      'Thank you for your report. We reviewed it and took action.',
    );
    expect(NTF.suspended('abuse').title).toBe(
      'Your account was suspended. Reason: reports of abusive behaviour from other members.',
    );
    expect(NTF.reinstated(at).title).toBe('Your account was reinstated on 28 October 2026.');
    expect(NTF.publishingRestored().title).toBe('Publishing was restored on your profile.');
  });

  it('never shows a reason code, a dash or a link to the member', () => {
    for (const copy of all) {
      expect(copy.code).toMatch(/^NTF-(32|34|35|36|53|54|55)$/);
      expect(copy.title).not.toMatch(/_|—|–|https?:/);
      expect(copy.deepLink === null || copy.deepLink.startsWith('/')).toBe(true);
    }
    expect(NTF.warning('not_a_code').title).toContain('Reason: a review by our team.');
  });

  it('keeps NTF-32 in-app and opens the notification centre, and NTF-53 in the locked security group', () => {
    expect(NTF.reportOutcome('suspend')).toMatchObject({ group: 'safety', deepLink: null });
    expect(NTF.signedOutEverywhere(at)).toMatchObject({ code: 'NTF-53', group: 'security' });
  });
});
