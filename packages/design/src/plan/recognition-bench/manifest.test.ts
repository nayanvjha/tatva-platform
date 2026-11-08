import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RECOGNITION_TAGS, parseRecognitionLabel } from './labels';
import type { BenchLayout } from './layouts';
import { renderBenchImage, type DrawProfile } from './render';

const dir = join(__dirname, '..', '..', '..', 'benchmark', 'recognition-v0');

interface Row {
  id: string;
  file: string;
  label: string;
  width: number;
  height: number;
  sha256: string;
  hash_of: 'grey_pixels' | 'file_bytes';
  split: 'dev' | 'holdout';
  tags: string[];
  draw?: { layout: string; profile: DrawProfile; seed: number };
  licence: { kind: string; licence_url: string; read_on: string; commercial_use: unknown };
}

const manifest = JSON.parse(readFileSync(join(dir, 'MANIFEST.json'), 'utf8')) as {
  counts: { images: number; dev: number; holdout: number; real: number; synthetic: number };
  images: Row[];
};

describe('recognition-v0 manifest (DS-022)', () => {
  it('has at least 60 rows with unique ids and about a 70/30 split', () => {
    expect(manifest.images.length).toBeGreaterThanOrEqual(60);
    expect(new Set(manifest.images.map((r) => r.id)).size).toBe(manifest.images.length);
    const holdout = manifest.images.filter((r) => r.split === 'holdout').length;
    expect(holdout / manifest.images.length).toBeGreaterThan(0.25);
    expect(holdout / manifest.images.length).toBeLessThan(0.35);
    expect(manifest.counts.images).toBe(manifest.images.length);
    expect(manifest.counts.real + manifest.counts.synthetic).toBe(manifest.images.length);
  });

  it('every row has a licence with a URL or rights note, a read date and commercial use true', () => {
    for (const r of manifest.images) {
      expect(r.licence.commercial_use, r.id).toBe(true);
      expect(r.licence.licence_url.length, r.id).toBeGreaterThan(0);
      expect(r.licence.read_on, r.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(['tatva_drawn', 'founder_supplied', 'licensed'], r.id).toContain(r.licence.kind);
      for (const t of r.tags) expect(RECOGNITION_TAGS as readonly string[], r.id).toContain(t);
    }
  });

  it('every label parses and agrees with its manifest row', () => {
    for (const r of manifest.images) {
      const parsed = parseRecognitionLabel(JSON.parse(readFileSync(join(dir, r.label), 'utf8')));
      if (!parsed.ok) throw new Error(`${r.id}: ${parsed.errors.join('; ')}`);
      const l = parsed.value;
      expect(l.id).toBe(r.id);
      expect(l.image.sha256).toBe(r.sha256);
      expect([l.image.width, l.image.height]).toEqual([r.width, r.height]);
      expect(l.tags).toEqual(r.tags);
      expect(l.licence.commercial_use).toBe(true);
    }
  });

  // One test per image, so a slow machine never meets the 30 s per-test limit.
  const layouts = new Map<string, BenchLayout>();
  it.each(manifest.images.map((r) => [r.id, r] as const))(
    '%s redraws to the hash and labels on record',
    (_id, r) => {
      expect(r.hash_of).toBe('grey_pixels');
      expect(r.licence.kind).toBe('tatva_drawn');
      const d = r.draw!;
      if (!layouts.has(d.layout))
        layouts.set(d.layout, JSON.parse(readFileSync(join(dir, d.layout), 'utf8')) as BenchLayout);
      const out = renderBenchImage(layouts.get(d.layout)!, d.profile, d.seed);
      expect(createHash('sha256').update(out.image.data).digest('hex')).toBe(r.sha256);
      const label = JSON.parse(readFileSync(join(dir, r.label), 'utf8'));
      expect(out.label.walls).toEqual(label.walls);
      expect(out.label.openings).toEqual(label.openings);
      expect(out.label.dimension_texts).toEqual(label.dimension_texts);
    },
  );

  it('rejects a label without commercial use', () => {
    const r = manifest.images[0]!;
    const l = JSON.parse(readFileSync(join(dir, r.label), 'utf8'));
    l.licence.commercial_use = false;
    const parsed = parseRecognitionLabel(l);
    expect(parsed.ok).toBe(false);
  });
});
