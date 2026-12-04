import { describe, expect, it } from 'vitest';
import {
  channelDecision,
  EMAIL_CODES,
  emailChannelSettings,
  emailCopyProblems,
  emailGroups,
  emailNoticeCopy,
  emailVerificationCopy,
  normalizeEmailToken,
  type ChannelContext,
} from './notification-channels';
import { OFFABLE_GROUPS, PUSH_CODES } from './push';

/** W4.05: which codes may go by email, the staff narrowing, the decision and the copy rules. */
describe('EMAIL_CODES', () => {
  it('holds only push codes in off-able groups: no locked group ever goes by email', () => {
    for (const [code, entry] of Object.entries(EMAIL_CODES)) {
      expect(PUSH_CODES[code]?.group, code).toBe(entry.group);
      expect(OFFABLE_GROUPS.has(entry.group), code).toBe(true);
    }
    for (const locked of ['NTF-10', 'NTF-15', 'NTF-33', 'NTF-35', 'NTF-70']) {
      expect(EMAIL_CODES[locked]).toBeUndefined();
    }
    // Chat notices stay push only.
    for (const chat of ['NTF-16', 'NTF-17', 'NTF-18']) expect(EMAIL_CODES[chat]).toBeUndefined();
  });

  it('the staff setting narrows the list and never widens it', () => {
    const all = emailChannelSettings(null);
    expect(all.codes.size).toBe(Object.keys(EMAIL_CODES).length);
    expect(all).toMatchObject({ sendDelayMin: 60, verifyTokenHours: 24 });
    const narrow = emailChannelSettings({
      email: { codes: ['NTF-72', 'NTF-10', 'NTF-17', 'NTF-00'], send_delay_min: 5 },
    });
    expect([...narrow.codes]).toEqual(['NTF-72']);
    expect(narrow.sendDelayMin).toBe(5);
    expect(emailChannelSettings({ email: { codes: [] } }).codes.size).toBe(0);
    expect(emailGroups(emailChannelSettings({ email: { codes: [] } }))).toEqual([]);
    expect(emailGroups(all)).toEqual(['messages']);
    // Broken values fall back to the defaults.
    expect(
      emailChannelSettings({ email: { send_delay_min: -1, verify_token_hours: 'x' } }),
    ).toMatchObject({
      sendDelayMin: 60,
      verifyTokenHours: 24,
    });
  });
});

describe('channelDecision', () => {
  const base: ChannelContext = {
    channel: 'email',
    code: 'NTF-72',
    codeAllowed: true,
    recipientState: 'active',
    blocked: false,
    groupEnabled: true,
    consented: true,
    addressReady: true,
  };
  it('sends when every check holds and names the first one that fails', () => {
    expect(channelDecision(base)).toBe('send');
    expect(channelDecision({ ...base, code: 'NTF-10' })).toBe('not_on_channel');
    expect(channelDecision({ ...base, codeAllowed: false })).toBe('not_on_channel');
    expect(channelDecision({ ...base, recipientState: 'deletion_pending' })).toBe(
      'recipient_inactive',
    );
    expect(channelDecision({ ...base, recipientState: 'suspended' })).toBe('recipient_inactive');
    expect(channelDecision({ ...base, blocked: true })).toBe('blocked');
    expect(channelDecision({ ...base, groupEnabled: false })).toBe('preference_off');
    expect(channelDecision({ ...base, consented: false })).toBe('consent_withdrawn');
    expect(channelDecision({ ...base, addressReady: false })).toBe('address_unverified');
    expect(channelDecision({ ...base, read: true })).toBe('read_in_app');
    expect(channelDecision({ ...base, stillTrue: false })).toBe('stale');
    expect(channelDecision({ ...base, capReached: true })).toBe('cap_reached');
  });
});

describe('email copy', () => {
  it('every code renders within the rules, from its title and the fixed line only', () => {
    for (const code of Object.keys(EMAIL_CODES)) {
      const copy = emailNoticeCopy({
        code,
        title: 'Ankit Sharma sent a new estimate for Kitchen and living room',
        deepLink: '/record/7f1c2b8e-6c1a-4c55-9a4b-0d7a1a2b3c4d',
      })!;
      expect(copy, code).toBeTruthy();
      expect(emailCopyProblems(`${copy.subject}\n${copy.text}`), code).toEqual([]);
      expect(copy.text).toContain('tatva://record/7f1c2b8e-6c1a-4c55-9a4b-0d7a1a2b3c4d');
      expect(copy.text).toContain('tatva://account/notifications');
      expect(copy.subject).not.toMatch(/\n/);
    }
    expect(emailNoticeCopy({ code: 'NTF-17', title: 'x', deepLink: null })).toBeNull();
  });

  it('falls back to the fixed title when a title breaks a rule, and never mails the in-app body', () => {
    const copy = emailNoticeCopy({
      code: 'NTF-72',
      title: 'Ankit changed the estimate for Flat 9876543210 ₹5,00,000',
      deepLink: null,
    })!;
    expect(copy.subject).toBe('An estimate was updated');
    expect(emailCopyProblems(copy.text)).toEqual([]);
    const multi = emailNoticeCopy({
      code: 'NTF-73',
      title: 'Asha\naccepted\t the estimate.',
      deepLink: null,
    })!;
    expect(multi.subject).toBe('Asha accepted the estimate');
  });

  it('the checker catches amounts, numbers, addresses, web links, dashes and a bare AI', () => {
    expect(emailCopyProblems('Total ₹5,000')).toContain('amount');
    expect(emailCopyProblems('Rs 500 due')).toContain('amount');
    expect(emailCopyProblems('Call 98765 43210')).toContain('long number');
    expect(emailCopyProblems('mail asha@example.test')).toContain('email sign');
    expect(emailCopyProblems('see https://x.test')).toContain('web link');
    expect(emailCopyProblems('a — b')).toContain('dash');
    expect(emailCopyProblems('Your AI concept')).toContain('bare AI');
    expect(emailCopyProblems('Your Tatva AI concept')).toEqual([]);
  });

  it('verification codes: typed forms normalise, wrong ones do not; the mail carries the code and link', () => {
    expect(normalizeEmailToken('abcd-efgh')).toBe('ABCDEFGH');
    expect(normalizeEmailToken(' ab cd ef gh ')).toBe('ABCDEFGH');
    expect(normalizeEmailToken('ABCDEFG0')).toBeNull();
    expect(normalizeEmailToken('ABCDEFG')).toBeNull();
    const mail = emailVerificationCopy('ABCD2345', 24);
    expect(mail.text).toContain('ABCD2345');
    expect(mail.text).toContain('tatva://account/notifications?email_token=ABCD2345');
    expect(mail.text).toContain('24 hours');
    expect(/[–—]/.test(mail.text)).toBe(false);
  });
});
