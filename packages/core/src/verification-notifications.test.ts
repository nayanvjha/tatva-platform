import { describe, expect, it } from 'vitest';
import {
  ntf08DedupeKey,
  ntf08SlaPassed,
  ntf10Verified,
  ntf11NeedsMore,
  ntf12Rejected,
  ntf13Revoked,
  ntf49ChangeApproved,
  ntf50ChangeNotApproved,
  ntf51Reinstated,
  VERIFICATION_REASON_TEXT,
  verificationDecisionDedupeKey,
  verificationReasonText,
  verificationStandingDedupeKey,
} from './index';

describe('verification notices (11 NTF-08 to NTF-13, SRS §22 NTF-49 to NTF-51)', () => {
  it('uses the 11 in-app copy, the locked group and P-11 as the deep link', () => {
    expect(ntf10Verified()).toEqual({
      code: 'NTF-10',
      group: 'verification',
      priority: 'critical',
      title: 'Your profile is verified and now visible to homeowners.',
      body: null,
      deepLink: '/pro/verification',
    });
    expect(ntf11NeedsMore(1).title).toBe('1 document needs attention before we can verify you.');
    expect(ntf11NeedsMore(3).title).toBe('3 documents need attention before we can verify you.');
    expect(ntf12Rejected(VERIFICATION_REASON_TEXT.document_expired!).title).toBe(
      'We could not verify your profile. Reason: This document has expired. Upload a current one.',
    );
    expect(ntf13Revoked('spam').title).toBe(
      'Your verification was paused. Reason: spam. Your existing conversations stay open.',
    );
    expect(ntf13Revoked('other').title).toContain('Reason: a review by our team.');
    expect(ntf49ChangeApproved('gstin').title).toBe(
      'We approved your change to your GSTIN. It is now on your public profile.',
    );
    expect(ntf50ChangeNotApproved('business_name', 'Does not match.').title).toBe(
      'We could not approve your change to your business name. Reason: Does not match. Your profile still shows the earlier value.',
    );
    expect(ntf51Reinstated()).toMatchObject({ code: 'NTF-51', priority: 'high' });
  });

  it('reads the note for other and a fallback when nothing is given', () => {
    expect(verificationReasonText('other', 'Photo of a screen.')).toBe('Photo of a screen.');
    expect(verificationReasonText('reference_negative', null)).toContain('One reference');
    expect(verificationReasonText(null, null)).toBe(
      'Our team could not verify the details you sent.',
    );
  });

  it('writes NTF-08 as a staff row with no name, and keys every notice once', () => {
    const copy = ntf08SlaPassed('c1', 26);
    expect(copy).toMatchObject({ code: 'NTF-08', group: 'ops', deepLink: '/verifications/c1' });
    expect(copy.body).toContain('26 hours ago');
    expect(ntf08DedupeKey('c1', new Date(1000))).toBe('ntf08:c1:1000');
    expect(verificationDecisionDedupeKey('NTF-10', 'c1', 'e1')).toBe('ntf10:c1:e1');
    expect(verificationStandingDedupeKey('NTF-13', 'p1', 'e2')).toBe('ntf13:p1:e2');
  });
});
