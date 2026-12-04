import { describe, expect, it } from 'vitest';
import * as m from './index';
import {
  badgeText,
  compareAppVersions,
  fit,
  OFFABLE_GROUPS,
  PUSH_CODES,
  pushCopy,
  pushCopyProblems,
  pushDecision,
  type PushContext,
  type PushInput,
} from './push';

/** Sample inputs per code, long and awkward on purpose, for the lint over the whole catalogue. */
const LONG = 'Venkataraghavan Subramaniam Interior Works and Modular Kitchens';
const samples: PushInput[] = [
  {
    code: 'NTF-16',
    homeownerFirstName: 'Ritu',
    category: 'Interior Designer',
    locality: 'Sector 56',
  },
  { code: 'NTF-16', homeownerFirstName: LONG, category: LONG, locality: LONG },
  { code: 'NTF-16', homeownerFirstName: 'Ritu', category: null, locality: 'Sector 56' },
  { code: 'NTF-17', senderLabel: 'Ananya Sethi', unread: 1 },
  { code: 'NTF-17', senderLabel: LONG, unread: 3 },
  { code: 'NTF-17', senderLabel: '', unread: 1 },
  { code: 'NTF-18', professionalLabel: 'Sethi Design Studio', reason: 'fully_booked' },
  { code: 'NTF-18', professionalLabel: LONG, reason: 'project_size_mismatch' },
  { code: 'NTF-15', projectTitle: 'Builder floor renovation, Sushant Lok' },
  { code: 'NTF-15', projectTitle: `${LONG} ${LONG} ${LONG}` },
  ...[
    'NTF-10',
    'NTF-11',
    'NTF-12',
    'NTF-13',
    'NTF-33',
    'NTF-34',
    'NTF-35',
    'NTF-36',
    'NTF-49',
    'NTF-50',
    'NTF-51',
    'NTF-54',
    'NTF-55',
    'NTF-70',
    'NTF-71',
    'NTF-72',
    'NTF-73',
    'NTF-74',
    'NTF-75',
    'NTF-76',
    'NTF-91',
    'NTF-92',
    'NTF-93',
    'NTF-94',
    'NTF-95',
    'NTF-96',
    'NTF-97',
    'NTF-98',
    'NTF-99',
    'NTF-40',
    'NTF-41',
  ].map((code) => ({ code })),
];

describe('push catalogue (P11)', () => {
  it('draws the main sheet strings', () => {
    expect(pushCopy(samples[0]!)).toEqual({
      title: 'New enquiry from Ritu',
      body: 'About Interior Designer in Sector 56. Open Messages to reply.',
    });
    expect(pushCopy(samples[3]!)).toEqual({ title: 'Ananya Sethi', body: 'Sent you a message.' });
    expect(pushCopy({ code: 'NTF-17', senderLabel: 'Arjun Mehta', unread: 3 })?.body).toBe(
      'Sent you 3 new messages.',
    );
    expect(pushCopy(samples[6]!)).toEqual({
      title: 'Sethi Design Studio cannot take this on',
      body: 'Reason: Fully booked right now. Find other professionals in Discover.',
    });
    expect(pushCopy(samples[8]!)?.body).toBe(
      '"Builder floor renovation, Sushant Lok" is not public right now. See why.',
    );
    expect(pushCopy({ code: 'NTF-10' })).toEqual({
      title: 'You are verified',
      body: 'Your profile is now visible to homeowners in Gurugram.',
    });
    expect(pushCopy({ code: 'NTF-14' })).toBeNull();
    expect(pushCopy({ code: 'NTF-37' })).toBeNull();
  });

  it('keeps every push within the rules for every sample input', () => {
    for (const s of samples) {
      const copy = pushCopy(s);
      expect({ code: s.code, copy: copy !== null }).toEqual({ code: s.code, copy: true });
      expect({ code: s.code, problems: pushCopyProblems(copy!) }).toEqual({
        code: s.code,
        problems: [],
      });
    }
    expect(pushCopyProblems({ title: 'Call 9876543210', body: 'x' })).toContain('long number');
    expect(pushCopyProblems({ title: 'a', body: 'See https://x.example' })).toContain('link');
    expect(pushCopyProblems({ title: 'a', body: 'mail a@b.in' })).toContain('email sign');
  });

  it('fits long names at a word boundary', () => {
    expect(fit('short', 10)).toBe('short');
    expect(fit('Venkataraghavan Subramaniam', 20)).toBe('Venkataraghavan…');
    expect(fit('x'.repeat(30), 10)).toBe(`${'x'.repeat(9)}…`);
  });

  it('maps codes to groups and Android channels; only messages can be turned off', () => {
    expect(PUSH_CODES['NTF-17']).toEqual({ group: 'messages', channel: 'messages' });
    expect(PUSH_CODES['NTF-10']).toEqual({ group: 'verification', channel: 'account' });
    expect(PUSH_CODES['NTF-70']).toEqual({ group: 'account', channel: 'account' });
    expect([...OFFABLE_GROUPS]).toEqual(['messages']);
  });

  const ctx = (over: Partial<PushContext> = {}): PushContext => ({
    code: 'NTF-17',
    recipientState: 'active',
    blocked: false,
    groupEnabled: true,
    consented: true,
    deviceReady: true,
    recentlyRead: false,
    ...over,
  });

  it.each([
    [{}, 'send'],
    [{ code: 'NTF-14' }, 'not_pushable'],
    [{ recipientState: 'deleted' }, 'recipient_inactive'],
    [{ blocked: true }, 'blocked'],
    [{ recipientState: 'suspended' }, 'recipient_inactive'],
    [{ groupEnabled: false }, 'preference_off'],
    [{ consented: false }, 'consent_withdrawn'],
    [{ deviceReady: false }, 'no_device'],
    [{ recentlyRead: true }, 'recently_read'],
    [{ code: 'NTF-10', groupEnabled: false, consented: false }, 'send'],
    [{ code: 'NTF-13', recipientState: 'suspended' }, 'send'],
    [{ code: 'NTF-10', recentlyRead: true }, 'send'],
  ] as const)('decides %j as %s', (over, outcome) => {
    expect(pushDecision(ctx(over as Partial<PushContext>))).toBe(outcome);
  });

  it('caps badges and compares versions', () => {
    expect(badgeText(0, 9)).toBeNull();
    expect(badgeText(9, 9)).toBe('9');
    expect(badgeText(10, 9)).toBe('9+');
    expect(badgeText(100, 99)).toBe('99+');
    expect(compareAppVersions('0.1.0', '0.2.0')).toBe(-1);
    expect(compareAppVersions('0.10.0', '0.9.0')).toBe(1);
    expect(compareAppVersions('1.0', '1.0.0')).toBe(0);
  });
});

describe('push deep links (D-P11-14)', () => {
  const id = '7f1c2b8e-6c1a-4c55-9a4b-0d7a1a2b3c4d';
  it('every pushed code links to a known app route', () => {
    const links: [string, string][] = [
      ['NTF-10', m.ntf10Verified().deepLink],
      ['NTF-11', m.ntf11NeedsMore(1).deepLink],
      ['NTF-12', m.ntf12Rejected('x').deepLink],
      ['NTF-13', m.ntf13Revoked('documents_invalid').deepLink],
      ['NTF-15', m.ntf15PortfolioProjectAutoHidden('Kitchen', id).deepLink],
      ['NTF-16', m.ntf16NewEnquiry('Asha', id).deepLink],
      ['NTF-17', m.ntf17NewMessage('Asha', id).deepLink],
      ['NTF-18', m.ntf18EnquiryDeclined('Meera', 'fully_booked', id).deepLink],
      ['NTF-33', m.ntf33MessageUnderReview(id).deepLink],
      ['NTF-33', m.ntf33PortfolioPhotoHidden(id).deepLink],
      ['NTF-49', m.ntf49ChangeApproved('bio').deepLink],
      ['NTF-50', m.ntf50ChangeNotApproved('bio', 'x').deepLink],
      ['NTF-51', m.ntf51Reinstated().deepLink],
      ['NTF-70', '/app/update'],
      ['NTF-71', `/record/${id}`],
    ];
    for (const [code, link] of links) {
      expect(m.isPushCode(code), code).toBe(true);
      expect(m.routeForLink(link), `${code} ${link}`).not.toBeNull();
    }
    expect(m.routeForLink('/admin/verifications/1')).toBeNull();
    // BF-151: a home plan opens the read-only viewer; the sheet flag is not a push link.
    expect(m.routeForLink(`/plans/${id}`)).toBe('/plans/[id]');
    expect(m.routeForLink(`/plans/${id}/edit`)).toBeNull();
    expect(m.routeForLink(null)).toBeNull();
  });
});
