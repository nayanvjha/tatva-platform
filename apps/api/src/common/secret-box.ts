import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM for small secrets at rest (TOTP seeds; 07 principle 11). Layout: 12-byte nonce,
 * 16-byte tag, ciphertext. The key version is stored beside the ciphertext so keys can rotate.
 * Deployed environments load the key from Secrets Manager; KMS envelope encryption replaces the
 * static key before launch (D-P3-12).
 */
export class SecretBox {
  constructor(
    private readonly key: Buffer,
    readonly version: number,
  ) {
    if (key.length !== 32) throw new Error('secret box key must be 32 bytes');
  }

  seal(plain: Buffer): Buffer {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), body]);
  }

  open(sealed: Buffer): Buffer {
    const nonce = sealed.subarray(0, 12);
    const tag = sealed.subarray(12, 28);
    const decipher = createDecipheriv('aes-256-gcm', this.key, nonce);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]);
  }
}
