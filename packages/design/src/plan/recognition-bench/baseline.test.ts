import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RecognitionLabel } from './labels';
import type { BenchLayout } from './layouts';
import { wallIoU } from './metrics';
import { renderBenchImage, type DrawProfile } from './render';
import { PS1_WALL_FINDER } from './runner';

const dir = join(__dirname, '..', '..', '..', 'benchmark', 'recognition-v0');

/**
 * Regression floor for the PS-1 wall finder on three clean drawn images (dev split). Measured on
 * 8 Nov 2026 (report recognition-ps1-2026-11-08): rv0-001 0.766, rv0-010 0.7154, rv0-028 0.6835.
 * The floor is the lowest of these less a 0.05 margin (D-DS-077).
 */
const FLOOR = 0.63;

describe('PS-1 wall finder baseline (DS-022)', () => {
  const manifest = JSON.parse(readFileSync(join(dir, 'MANIFEST.json'), 'utf8')) as {
    images: {
      id: string;
      label: string;
      draw: { layout: string; profile: DrawProfile; seed: number };
    }[];
  };
  for (const id of ['rv0-001', 'rv0-010', 'rv0-028']) {
    it(`keeps wall IoU above ${FLOOR} on ${id}`, () => {
      const row = manifest.images.find((r) => r.id === id)!;
      const layout = JSON.parse(readFileSync(join(dir, row.draw.layout), 'utf8')) as BenchLayout;
      const label = JSON.parse(readFileSync(join(dir, row.label), 'utf8')) as RecognitionLabel;
      const { image } = renderBenchImage(layout, row.draw.profile, row.draw.seed);
      const iou = wallIoU(label, PS1_WALL_FINDER.run(image), label.image);
      expect(iou).toBeGreaterThan(FLOOR);
    });
  }
});
