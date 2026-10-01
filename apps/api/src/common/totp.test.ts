import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SecretBox } from './secret-box';
import { base32Decode, base32Encode, hotp, otpauthUri, stepAt, verifyTotp } from './totp';

// RFC 6238 Appendix B, SHA-1, secret "12345678901234567890" (8 digits; the last 6 are the 6-digit code).
const RFC_SECRET = Buffer.from('12345678901234567890');
const VECTORS: [number, string][] = [
  [59, '94287082'],
  [1111111109, '07081804'],
  [1111111111, '14050471'],
  [1234567890, '89005924'],
  [2000000000, '69279037'],
];

describe('TOTP (RFC 6238)', () => {
  it('matches the RFC test vectors', () => {
    for (const [t, code] of VECTORS) expect(hotp(RFC_SECRET, stepAt(t), 8)).toBe(code);
  });

  it('accepts the current code with one step of tolerance and rejects replays', () => {
    const t = 1_790_000_000;
    const code = hotp(RFC_SECRET, stepAt(t));
    const step = verifyTotp(RFC_SECRET, code, null, t + 25);
    expect(step).toBe(stepAt(t));
    expect(verifyTotp(RFC_SECRET, code, step, t)).toBeNull();
    expect(verifyTotp(RFC_SECRET, hotp(RFC_SECRET, stepAt(t) - 2), null, t)).toBeNull();
    expect(verifyTotp(RFC_SECRET, '12345', null, t)).toBeNull();
  });

  it('round-trips base32 and builds an otpauth URI', () => {
    const secret = randomBytes(20);
    expect(base32Decode(base32Encode(secret))).toEqual(secret);
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    const uri = otpauthUri(secret, 'Tatva', 'ops@tatva.test');
    expect(uri).toMatch(
      /^otpauth:\/\/totp\/Tatva%3Aops%40tatva\.test\?secret=[A-Z2-7]+&issuer=Tatva/,
    );
  });
});

describe('SecretBox', () => {
  it('seals and opens, and refuses tampered data', () => {
    const box = new SecretBox(randomBytes(32), 1);
    const sealed = box.seal(Buffer.from('seed'));
    expect(box.open(sealed).toString()).toBe('seed');
    sealed[sealed.length - 1]! ^= 1;
    expect(() => box.open(sealed)).toThrow();
  });
});
