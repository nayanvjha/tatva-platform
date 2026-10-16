import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM for small secrets at rest (TOTP seeds, verification field values; 07 principle 11).
 * Layout: 12-byte nonce, 16-byte tag, ciphertext. The key version is stored beside the ciphertext
 * so keys can rotate. Railway has no KMS (D-RW-07, D-P7-02): keys are environment variables.
 * Optional additional data (`aad`) binds a value to its field, so a sealed value copied into
 * another field does not open there.
 */
export class SecretBox {
  constructor(
    private readonly key: Buffer,
    readonly version: number,
  ) {
    if (key.length !== 32) throw new Error('secret box key must be 32 bytes');
  }

  seal(plain: Buffer, aad?: Buffer): Buffer {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    if (aad) cipher.setAAD(aad);
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), body]);
  }

  open(sealed: Buffer, aad?: Buffer): Buffer {
    if (sealed.length < 28) throw new Error('sealed value is too short');
    const nonce = sealed.subarray(0, 12);
    const tag = sealed.subarray(12, 28);
    const decipher = createDecipheriv('aes-256-gcm', this.key, nonce);
    decipher.setAuthTag(tag);
    if (aad) decipher.setAAD(aad);
    return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]);
  }
}

/**
 * A current key plus earlier keys, each with its version (D-P7-02). New values are always sealed
 * with the current key; a stored value is opened by the key its stored version names, so values
 * sealed before a rotation still open until they are re-sealed.
 */
export class SecretKeyring {
  private readonly boxes = new Map<number, SecretBox>();

  constructor(
    private readonly current: SecretBox,
    previous: SecretBox[] = [],
  ) {
    this.boxes.set(current.version, current);
    for (const box of previous) {
      if (this.boxes.has(box.version)) throw new Error('key versions must be distinct');
      this.boxes.set(box.version, box);
    }
  }

  get version(): number {
    return this.current.version;
  }

  seal(plain: Buffer, aad?: Buffer): { sealed: Buffer; version: number } {
    return { sealed: this.current.seal(plain, aad), version: this.current.version };
  }

  open(sealed: Buffer, version: number, aad?: Buffer): Buffer {
    const box = this.boxes.get(version);
    if (!box) throw new Error(`no key for version ${version}`);
    return box.open(sealed, aad);
  }
}
