import { AiCapabilityLive } from '@tatva/contracts';
import {
  EMAIL_CODES,
  emailCopyProblems,
  emailNoticeCopy,
  ntf40HandoverPackReady,
  SMS_CODES,
  smsCopyProblems,
  smsNoticeCopy,
} from '@tatva/core';
import { describe, expect, it } from 'vitest';
import { NTF, type InAppCopy } from './catalogue';

describe('NTF-67 Tatva AI run ready (MB-8-T20)', () => {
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

describe('NTF-77 and NTF-78 plan sharing and comments (BF-140, DS-059, DS-060)', () => {
  const plan = '6f1c2f9e-6c5b-4e8a-9a51-3a1d1b2c4d5e';
  const thread = '7a1c2f9e-6c5b-4e8a-9a51-3a1d1b2c4d5e';
  it('names the first name only and opens the web Plan Studio', () => {
    expect(NTF.planShared('Asha', plan)).toMatchObject({
      code: 'NTF-77',
      group: 'messages',
      title: 'Asha shared a plan with you',
    });
    expect(NTF.planComment('Ravi', 'mention', plan, thread)).toMatchObject({
      code: 'NTF-78',
      group: 'messages',
      body: null,
      deepLink: `/studio/plan/${plan}?thread=${thread}`,
    });
    expect(NTF.planComment('Ravi', 'reply', plan, thread).title).toBe(
      'Ravi replied to a comment on a plan',
    );
    expect(NTF.planComment('Ravi', 'thread', plan, thread).title).toBe(
      'Ravi commented on your plan',
    );
  });
});

describe('NTF-41 job closed (Scenario 2 W4.03)', () => {
  const job = '6f1c2f9e-6c5b-4e8a-9a51-3a1d1b2c4d5e';
  it('tells the professional the job closed, opens the job, and says nothing about money moving', () => {
    const copy = NTF.projectClosed('Priya', 'Kitchen and living room', job);
    expect(copy).toEqual({
      code: 'NTF-41',
      group: 'messages',
      priority: 'normal',
      title: 'Priya accepted handover. Kitchen and living room is closed.',
      body: 'The record and the handover pack stay in Tatva for you both.',
      deepLink: `/record/${job}`,
    });
    expect(JSON.stringify(copy)).not.toMatch(/paid|payment|due|\u2014|\u2013/i);
  });
});

describe('email copy over the catalogue (Scenario 2 W4.05)', () => {
  const p = '7f1c2b8e-6c1a-4c55-9a4b-0d7a1a2b3c4d';
  const m = '0d7a1a2b-6c1a-4c55-9a4b-7f1c2b8e3c4d';
  const every: InAppCopy[] = [
    NTF.projectProposed('Ankit Sharma', 'Kitchen and living room', p),
    NTF.estimateToReview('Ankit Sharma', 'Kitchen and living room', p, false),
    NTF.estimateToReview('Ankit Sharma', 'Kitchen and living room', p, true),
    NTF.estimateAccepted('Priya Kapoor', 'Kitchen and living room', p, false),
    NTF.estimateDeclined('Priya Kapoor', 'Kitchen and living room', p),
    NTF.projectCancelled('Kitchen and living room', p),
    NTF.projectNudge('Ankit Sharma', 'Kitchen and living room', p),
    NTF.sampleToApprove('Flat 4B', p),
    NTF.sampleDecided('Flat 4B', p, false),
    NTF.milestoneSubmitted('Ankit Sharma', 'Kitchen carcass fitted', p, m),
    NTF.milestoneConfirmed('Priya Kapoor', 'Kitchen carcass fitted', p, m),
    NTF.milestoneDateMoved('Ankit Sharma', 'Kitchen carcass fitted', p, m),
    NTF.issueRaised('Priya Kapoor', 'Hinge loose', p, m),
    NTF.issueFixed('Ankit Sharma', 'Hinge loose', p, m),
    NTF.issueReopened('Priya Kapoor', 'Hinge loose', p, m),
    NTF.handoverRequested('Ankit Sharma', 'Kitchen and living room', p),
    NTF.projectClosed('Priya Kapoor', 'Kitchen and living room', p),
    ntf40HandoverPackReady('Kitchen and living room', p),
  ];

  it('every email code has a catalogue builder here, in the messages group', () => {
    expect(new Set(every.map((c) => c.code))).toEqual(new Set(Object.keys(EMAIL_CODES)));
    for (const c of every) expect(c.group, c.code).toBe('messages');
  });

  it('renders each one within the email rules: names and titles, the fixed line, the settings link', () => {
    for (const c of every) {
      const mail = emailNoticeCopy({ code: c.code, title: c.title, deepLink: c.deepLink })!;
      expect(emailCopyProblems(`${mail.subject}\n${mail.text}`), c.code).toEqual([]);
      expect(mail.subject, c.code).toBe(c.title.replace(/\.$/, ''));
      // Never the in-app body (it may grow to name what the other person wrote).
      if (c.body) expect(mail.text, c.code).not.toContain(c.body);
    }
  });
});

describe('SMS codes over the catalogue (Scenario 2 W4.06)', () => {
  const p = '7f1c2b8e-6c1a-4c55-9a4b-0d7a1a2b3c4d';
  const m = '0d7a1a2b-6c1a-4c55-9a4b-7f1c2b8e3c4d';
  const critical: InAppCopy[] = [
    NTF.estimateToReview('Ankit Sharma', 'Kitchen and living room', p, false),
    NTF.planSiteVisitRequested('Priya', m),
    NTF.milestoneSubmitted('Ankit Sharma', 'Kitchen carcass fitted', p, m),
    NTF.handoverRequested('Ankit Sharma', 'Kitchen and living room', p),
    NTF.projectClosed('Priya Kapoor', 'Kitchen and living room', p),
  ];

  it('every SMS code is a real catalogue code in the off-able messages group', () => {
    expect(new Set(critical.map((c) => c.code))).toEqual(new Set(Object.keys(SMS_CODES)));
    for (const c of critical) {
      expect(c.group, c.code).toBe('messages');
      expect(SMS_CODES[c.code]?.group, c.code).toBe(c.group);
    }
  });

  it('the text carries a name and the app link only: never the title, the body or an amount', () => {
    const link = 'https://tatva.in';
    for (const c of critical) {
      const sms = smsNoticeCopy({ code: c.code, name: 'Ankit Sharma', appLink: link })!;
      expect(smsCopyProblems(sms.text, link), c.code).toEqual([]);
      expect(sms.text, c.code).not.toContain('Kitchen');
      if (c.body) expect(sms.text, c.code).not.toContain(c.body);
    }
  });
});
