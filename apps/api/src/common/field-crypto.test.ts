import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../config/env';
import { FieldCrypto, FieldCryptoUnavailableError } from './field-crypto';
import { SecretBox, SecretKeyring } from './secret-box';

/** Keys are generated per test run; none is fixed, none is real. */
const key = () => randomBytes(32);
const crypto = (ring = new SecretKeyring(new SecretBox(key(), 1)), hmacKey = key()) =>
  FieldCrypto.fromKeys({ ring, hmacKey });

const GSTIN = '07AABCU9603R1ZM';

describe('FieldCrypto (D-P7-02, 10 §7.4)', () => {
  it('round-trips a value and never stores it in clear', () => {
    const fc = crypto();
    const { sealed, version } = fc.seal('vdoc.id_number', GSTIN);
    expect(version).toBe(1);
    expect(sealed.toString('utf8')).not.toContain(GSTIN);
    expect(sealed.toString('base64')).not.toContain(GSTIN);
    expect(fc.open('vdoc.id_number', sealed, version)).toBe(GSTIN);
    // A fresh nonce every time: the same value never seals to the same bytes.
    expect(fc.seal('vdoc.id_number', GSTIN).sealed.equals(sealed)).toBe(false);
  });

  it('keeps JSON values as base64 text that opens again', () => {
    const fc = crypto();
    const phone = fc.sealToText('vref.phone', '+919811111111');
    expect(phone.sealed).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(fc.openText('vref.phone', phone.sealed, phone.version)).toBe('+919811111111');
    const name = fc.sealToText('vref.name', 'Ravi Kümar');
    expect(fc.openText('vref.name', name.sealed, name.version)).toBe('Ravi Kümar');
  });

  it('refuses the wrong key, a tampered value, another field and an unknown version', () => {
    const fc = crypto();
    const other = crypto();
    const { sealed, version } = fc.seal('vref.phone', '+919811111111');
    expect(() => other.open('vref.phone', sealed, version)).toThrow();
    const tampered = Buffer.from(sealed);
    tampered[tampered.length - 1]! ^= 1;
    expect(() => fc.open('vref.phone', tampered, version)).toThrow();
    // Bound to its field: a phone copied into the name field does not open there.
    expect(() => fc.open('vref.name', sealed, version)).toThrow();
    expect(() => fc.open('vref.phone', sealed, 2)).toThrow(/no key for version 2/);
    expect(() => fc.open('vref.phone', Buffer.alloc(10), version)).toThrow(/too short/);
  });

  it('rotates: new values use the new version, older values open with the old key', () => {
    const oldKey = key();
    const hmacKey = key();
    const before = crypto(new SecretKeyring(new SecretBox(oldKey, 1)), hmacKey);
    const old = before.seal('vdoc.id_number', GSTIN);
    const after = crypto(
      new SecretKeyring(new SecretBox(key(), 2), [new SecretBox(oldKey, 1)]),
      hmacKey,
    );
    expect(after.currentVersion).toBe(2);
    expect(after.open('vdoc.id_number', old.sealed, old.version)).toBe(GSTIN);
    const fresh = after.seal('vdoc.id_number', GSTIN);
    expect(fresh.version).toBe(2);
    // Rotation leaves the blind index alone, so duplicates still match across versions.
    expect(after.blindIndex('gst_certificate', GSTIN)).toEqual(
      before.blindIndex('gst_certificate', GSTIN),
    );
    expect(() => new SecretKeyring(new SecretBox(key(), 1), [new SecretBox(key(), 1)])).toThrow(
      /distinct/,
    );
  });

  it('gives a stable blind index that ignores case and spacing, scoped by document type', () => {
    const fc = crypto();
    const a = fc.blindIndex('gst_certificate', GSTIN);
    expect(a).toHaveLength(32);
    expect(fc.blindIndex('gst_certificate', ' 07aabcu 9603r1zm ')).toEqual(a);
    expect(fc.blindIndex('trade_licence', GSTIN)).not.toEqual(a);
    expect(fc.blindIndex('gst_certificate', '07AABCU9603R1ZN')).not.toEqual(a);
  });

  it('keeps the index key separate: another HMAC key gives another index', () => {
    const encKey = key();
    const ring = () => new SecretKeyring(new SecretBox(encKey, 1));
    const one = crypto(ring(), key());
    const two = crypto(ring(), key());
    expect(one.blindIndex('gst_certificate', GSTIN)).not.toEqual(
      two.blindIndex('gst_certificate', GSTIN),
    );
    // And the encryption key alone cannot rebuild the index.
    const indexWithEncKey = crypto(ring(), encKey).blindIndex('gst_certificate', GSTIN);
    expect(one.blindIndex('gst_certificate', GSTIN)).not.toEqual(indexWithEncKey);
  });

  it('builds from the environment with earlier keys, and fails closed without keys', () => {
    const base = {
      APP_ENV: 'local',
      DATABASE_URL: 'postgres://postgres@127.0.0.1:5433/tatva',
      VALKEY_URL: 'redis://127.0.0.1:6380',
      OTP_HMAC_KEY: 'k'.repeat(40),
      STAFF_SECRET_KEY: key().toString('base64'),
      ADMIN_ORIGINS: 'http://admin.localhost:3000',
      S3_PRIVATE_BUCKET: 'tatva-local-private',
      S3_MEDIA_BUCKET: 'tatva-local-media',
    };
    const oldKey = key();
    const hmacKey = key().toString('base64');
    const v1 = FieldCrypto.fromEnv(
      loadEnv({
        ...base,
        VERIFICATION_ENC_KEY: oldKey.toString('base64'),
        VERIFICATION_HMAC_KEY: hmacKey,
      }),
    );
    const sealed = v1.seal('vdoc.id_number', GSTIN);
    const v2 = FieldCrypto.fromEnv(
      loadEnv({
        ...base,
        VERIFICATION_ENC_KEY: key().toString('base64'),
        VERIFICATION_ENC_KEY_VERSION: '2',
        VERIFICATION_ENC_KEY_PREVIOUS: `1:${oldKey.toString('base64')}`,
        VERIFICATION_HMAC_KEY: hmacKey,
      }),
    );
    expect(v2.configured).toBe(true);
    expect(v2.open('vdoc.id_number', sealed.sealed, 1)).toBe(GSTIN);

    const none = FieldCrypto.fromEnv(loadEnv(base));
    expect(none.configured).toBe(false);
    expect(() => none.seal('vdoc.id_number', GSTIN)).toThrow(FieldCryptoUnavailableError);
    expect(() => none.blindIndex('gst_certificate', GSTIN)).toThrow(FieldCryptoUnavailableError);
  });

  it('names no value in its errors', () => {
    const fc = crypto();
    const { sealed } = fc.seal('vdoc.id_number', GSTIN);
    try {
      fc.open('vdoc.id_number', sealed, 9);
      expect.unreachable();
    } catch (err) {
      expect(String(err)).not.toContain(GSTIN);
    }
  });
});
