import { describe, expect, it } from 'vitest';
import { REDACTED, redactForAudit } from './redact';

describe('redactForAudit (07 principle 8, SEC-11)', () => {
  it('redacts verification values, also inside nested objects and lists', () => {
    const out = redactForAudit({
      doc_types: ['gov_photo_id', 'gst_certificate'],
      documents: [
        { doc_type: 'gst_certificate', id_number: '07AABCU9603R1ZM', id_number_last4: 'R1ZM' },
      ],
      references: [
        { name: 'Ravi Kumar', phone: '+919811111111', relation: 'Client', outcome: 'pending' },
      ],
      case: { decision_note: 'Blurred photo', status: 'needs_more' },
    });
    expect(out).toEqual({
      doc_types: ['gov_photo_id', 'gst_certificate'],
      documents: [{ doc_type: 'gst_certificate', id_number: REDACTED, id_number_last4: REDACTED }],
      references: [{ name: REDACTED, phone: REDACTED, relation: REDACTED, outcome: 'pending' }],
      case: { decision_note: REDACTED, status: 'needs_more' },
    });
    expect(JSON.stringify(out)).not.toMatch(/07AABCU|9811111111|Ravi/);
  });

  it('keeps null as null', () => {
    expect(redactForAudit(null)).toBeNull();
  });
});
