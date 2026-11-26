import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MANIFEST_FILE, validateManifestText } from '../../scripts/room-eval';

/**
 * ARD 12 (prompt 12 E.1.4, H.2, I.4): the room image manifest holds no image bytes, web addresses,
 * absolute paths or member data, and no image file sits under apps/api/test except the intake
 * fixtures that were there before.
 */

const manifestPath = join(__dirname, 'eval', MANIFEST_FILE);
const text = readFileSync(manifestPath, 'utf8');

const BANNED: [string, RegExp][] = [
  ['phone number', /(?:\+?91[\s-]?)?(?<!\d)[6-9]\d{9}(?!\d)/],
  ['email', /[\w.+-]+@[\w-]+\.[\w.]+/],
  ['uuid (file or upload id)', /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i],
  ['storage key', /\buploads?\/[\w-]+|\bai_input\b/i],
  ['key-like secret', /\b(?:sk|pk|rk)[-_][A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}/],
];

/** The intake fixtures (TB-2) are the only images allowed under apps/api/test. */
const ALLOWED_IMAGES = [
  'ai/fixtures/blurred.png',
  'ai/fixtures/document.png',
  'ai/fixtures/not-a-room.png',
  'ai/fixtures/ok.png',
  'ai/fixtures/person.png',
  'ai/fixtures/too-close.png',
  'ai/fixtures/too-dark.png',
];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

describe('room-image-v1 manifest', () => {
  it('is valid, frozen and holds the cases the report counts', () => {
    const { manifest, issues } = validateManifestText(text);
    expect(issues).toEqual([]);
    expect(manifest!.frozen_at).toBe('2026-11-25');
    expect(manifest!.cases).toHaveLength(18);
    expect(manifest!.target).toEqual({
      photos: 40,
      references: 15,
      masks: 20,
      briefs_per_photo: 3,
    });
    expect(manifest!.note).toContain('R-22');
  });

  it('holds no member data (no phone, email, id, storage key or secret)', () => {
    for (const [name, re] of BANNED) expect(re.exec(text)?.[0], name).toBeUndefined();
    // Round 1 holds no private team photos at all; a member file can never be one of them.
    expect(text).not.toContain('"private"');
  });

  it('refuses data URIs, web addresses, absolute paths and bad refs', () => {
    const json = JSON.parse(text) as { cases: Record<string, unknown>[] };
    const bad = (mutate: (c: Record<string, unknown>) => void) => {
      const copy = structuredClone(json);
      mutate(copy.cases[0]!);
      return validateManifestText(JSON.stringify(copy)).issues.map((i) => i.message);
    };
    expect(bad((c) => (c.brief = 'see data:image/png;base64,AAAA'))).toContain('data URI found');
    expect(bad((c) => (c.brief = 'from https://example.com/room.jpg'))).toContain(
      'web address found',
    );
    expect(bad((c) => (c.brief = 'file /Users/someone/room.jpg'))).toContain('absolute path found');
    expect(
      bad((c) => (c.input = { source: 'sample', ref: '../secret.jpg', sha256: 'a'.repeat(64) })),
    ).toContain('sample ref must be a basename');
    expect(bad((c) => (c.input = { source: 'private', ref: 'k1' })).length).toBeGreaterThan(0);
    expect(validateManifestText('{not json').issues.map((i) => i.message)).toContain('not JSON');
  });

  it('every sample is a Tatva-owned wall sample whose bytes match the sha256', async () => {
    const { manifest } = validateManifestText(text);
    const { createHash } = await import('node:crypto');
    const dir = join(__dirname, '../../../web/public/wall-samples');
    for (const c of manifest!.cases)
      for (const r of [c.input, ...(c.references ?? []).map((x) => x.ref)])
        if (r.source === 'sample') {
          const sha = createHash('sha256')
            .update(readFileSync(join(dir, r.ref)))
            .digest('hex');
          expect(sha, r.ref).toBe(r.sha256);
        }
  });

  it('no image file under apps/api/test except the intake fixtures', () => {
    const root = join(__dirname, '..');
    const images = walk(root)
      .map((p) => relative(root, p))
      .filter((p) => /\.(?:jpe?g|png|webp|gif|heic|avif)$/i.test(p))
      .sort();
    expect(images).toEqual(ALLOWED_IMAGES);
  });
});
