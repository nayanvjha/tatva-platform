import { createHmac } from 'node:crypto';
import { normaliseIdNumber } from '@tatva/contracts';
import { type Env, parsePreviousKeys } from '../config/env';
import { SecretBox, SecretKeyring } from './secret-box';

/**
 * Field encryption for verification data (D-P7-02, D-P7-03, 10 §7.4). Business proof ID numbers
 * and reference names and phones are sealed with AES-256-GCM under `VERIFICATION_ENC_KEY`; the
 * stored `enc_key_version` picks the key that opens them. Duplicate detection uses a blind index:
 * HMAC-SHA256 under the separate `VERIFICATION_HMAC_KEY`, so the index cannot be reversed with the
 * encryption key and the encryption key never touches the index.
 *
 * Every sealed value is bound to its field with additional data, so a value copied from one
 * field into another does not open. Values and keys are never logged; errors name no value.
 * Only the API holds these keys; the worker never decrypts (it only erases).
 */
export const FIELD_CRYPTO = Symbol('FIELD_CRYPTO');

/** The fields that hold sealed values. Part of the additional data; never rename one in place. */
export type SealedField = 'vdoc.id_number' | 'vref.name' | 'vref.phone';

export class FieldCryptoUnavailableError extends Error {
  constructor() {
    super('verification keys are not configured');
    this.name = 'FieldCryptoUnavailableError';
  }
}

export interface SealedValue {
  sealed: Buffer;
  version: number;
}

export class FieldCrypto {
  private constructor(
    private readonly ring: SecretKeyring | null,
    private readonly hmacKey: Buffer | null,
  ) {}

  /** Builds from the validated environment. Without keys (local only) every use throws. */
  static fromEnv(env: Env): FieldCrypto {
    if (!env.VERIFICATION_ENC_KEY || !env.VERIFICATION_HMAC_KEY) return new FieldCrypto(null, null);
    const current = new SecretBox(
      Buffer.from(env.VERIFICATION_ENC_KEY, 'base64'),
      env.VERIFICATION_ENC_KEY_VERSION,
    );
    const previous = parsePreviousKeys(env.VERIFICATION_ENC_KEY_PREVIOUS).map(
      (p) => new SecretBox(p.key, p.version),
    );
    return FieldCrypto.fromKeys({
      ring: new SecretKeyring(current, previous),
      hmacKey: Buffer.from(env.VERIFICATION_HMAC_KEY, 'base64'),
    });
  }

  /** For tests and tools that hold keys directly. */
  static fromKeys(keys: { ring: SecretKeyring; hmacKey: Buffer }): FieldCrypto {
    if (keys.hmacKey.length !== 32) throw new Error('HMAC key must be 32 bytes');
    return new FieldCrypto(keys.ring, keys.hmacKey);
  }

  get configured(): boolean {
    return this.ring !== null && this.hmacKey !== null;
  }

  /** The version new values are sealed with. */
  get currentVersion(): number {
    return this.keyring().version;
  }

  seal(field: SealedField, value: string): SealedValue {
    return this.keyring().seal(Buffer.from(value, 'utf8'), aad(field));
  }

  open(field: SealedField, sealed: Buffer, version: number): string {
    return this.keyring().open(sealed, version, aad(field)).toString('utf8');
  }

  /** Base64 text for values kept inside JSON (`references_data`). */
  sealToText(field: SealedField, value: string): { sealed: string; version: number } {
    const { sealed, version } = this.seal(field, value);
    return { sealed: sealed.toString('base64'), version };
  }

  openText(field: SealedField, sealed: string, version: number): string {
    return this.open(field, Buffer.from(sealed, 'base64'), version);
  }

  /**
   * Blind index of an ID number (32 bytes, for `id_number_hmac`). Scoped by document type, so the
   * same characters under two document types do not match; normalised first, so spacing and case
   * do not hide a duplicate.
   */
  blindIndex(docType: string, idNumber: string): Buffer {
    if (!this.hmacKey) throw new FieldCryptoUnavailableError();
    return createHmac('sha256', this.hmacKey)
      .update(`id_number:${docType}:${normaliseIdNumber(idNumber)}`, 'utf8')
      .digest();
  }

  private keyring(): SecretKeyring {
    if (!this.ring) throw new FieldCryptoUnavailableError();
    return this.ring;
  }
}

function aad(field: SealedField): Buffer {
  return Buffer.from(`tatva:${field}`, 'utf8');
}
