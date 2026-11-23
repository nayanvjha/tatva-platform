import { AiProviderError, SegmentRequest, type ImageEditRequest } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { FAKE_LEAK_RGB, FakeAdapter, resetFakeFailures } from './fake';
import { decodePng, encodePng } from './png';

/** ARD 03B: the fake adapter honours masks and seeds deterministically, and segments (local and test only). */

const W = 40;
const H = 30;

/** A port mask: alpha 0 (edit) inside the rectangle x 10..19, y 5..14; alpha 255 elsewhere. */
function portMask(): Uint8Array {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const inside = x >= 10 && x < 20 && y >= 5 && y < 15;
      rgba[(y * W + x) * 4 + 3] = inside ? 0 : 255;
    }
  return encodePng(W, H, 4, rgba);
}

const MASK = portMask();
const file = (name: string) => ({
  file_id: '00000000-0000-4000-8000-000000000001',
  url: `https://files.example/${name}`,
  mime: 'image/png' as const,
  width: W,
  height: H,
  sha256: 'd'.repeat(64),
});

const req: ImageEditRequest = {
  capability: 'room_edit',
  model_id: 'fake-image-1',
  prompt_version: 'p1',
  instruction: 'A green sofa',
  images: [{ ...file('base.png'), role: 'base' }],
  concepts: 1,
  mask: file('mask.png'),
  seed: 42,
};

const reader = (url: string) =>
  url.endsWith('mask.png') ? Promise.resolve(MASK) : Promise.reject(new Error('unexpected read'));

describe('fake masked edits (ARD 03B)', () => {
  it('paints inside the mask and the leak colour outside, for 100 percent of pixels', async () => {
    const out = await new FakeAdapter(reader).editImage(req);
    const c = out.concepts[0]!;
    expect([c.width, c.height]).toEqual([W, H]);
    const { rgba } = decodePng(c.bytes);
    let inside = 0;
    let outside = 0;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const p = (y * W + x) * 4;
        const px = [rgba[p], rgba[p + 1], rgba[p + 2]];
        const isLeak =
          px[0] === FAKE_LEAK_RGB[0] && px[1] === FAKE_LEAK_RGB[1] && px[2] === FAKE_LEAK_RGB[2];
        if (x >= 10 && x < 20 && y >= 5 && y < 15) {
          expect(isLeak).toBe(false);
          inside++;
        } else {
          expect(isLeak).toBe(true);
          outside++;
        }
      }
    expect(inside).toBe(100);
    expect(outside).toBe(W * H - 100);
    expect(out.seed_used).toBe(42);
    expect(out.notes).toEqual([]);
  });

  it('gives identical bytes for the same request and seed, different bytes for another seed', async () => {
    const a = await new FakeAdapter(reader).editImage(req);
    const b = await new FakeAdapter(reader).editImage(req);
    const c = await new FakeAdapter(reader).editImage({ ...req, seed: 43 });
    expect(Buffer.from(a.concepts[0]!.bytes).equals(Buffer.from(b.concepts[0]!.bytes))).toBe(true);
    expect(Buffer.from(a.concepts[0]!.bytes).equals(Buffer.from(c.concepts[0]!.bytes))).toBe(false);
  });

  it('without a reader returns a solid image of the mask size; without a seed seed_used is null', async () => {
    const out = await new FakeAdapter().editImage({ ...req, seed: undefined });
    expect(out.concepts[0]).toMatchObject({ width: W, height: H });
    expect(out.seed_used).toBeNull();
  });

  it('injects the two new failure kinds', async () => {
    resetFakeFailures();
    for (const fail of ['bad_request', 'input_rejected'] as const) {
      const p = new FakeAdapter().editImage({ ...req, test: { fail } });
      await expect(p).rejects.toBeInstanceOf(AiProviderError);
      await expect(p).rejects.toMatchObject({ kind: fail });
    }
  });
});

describe('fake segmentation (ARD 03B)', () => {
  const seg = SegmentRequest.parse({
    capability: 'room_segment',
    model_id: 'fake-seg-1',
    image: { ...file('room.png'), width: 64, height: 48 },
    labels: ['sofa', 'lamp'],
  });

  it('returns one deterministic rectangle mask per label at the image size, score 0.9', async () => {
    const a = await new FakeAdapter().segment(seg);
    const b = await new FakeAdapter().segment(seg);
    expect(a.masks.map((m) => m.label)).toEqual(['sofa', 'lamp']);
    for (const m of a.masks) {
      expect([m.width, m.height, m.score]).toEqual([64, 48, 0.9]);
      const { rgba } = decodePng(m.bytes);
      const white = Array.from({ length: 64 * 48 }, (_, p) => rgba[p * 4]).filter(
        (v) => v === 255,
      ).length;
      expect(white).toBeGreaterThan(0);
      expect(white).toBeLessThan(64 * 48);
    }
    expect(a.masks.map((m) => Buffer.from(m.bytes).toString('hex'))).toEqual(
      b.masks.map((m) => Buffer.from(m.bytes).toString('hex')),
    );
    expect(a.masks[0]!.box).not.toEqual(a.masks[1]!.box);
  });

  it('boxes become masks; the refine needs labels, points or boxes', async () => {
    const out = await new FakeAdapter().segment({
      ...seg,
      labels: [],
      boxes: [{ x0: 0, y0: 0, x1: 0.5, y1: 0.5 }],
    });
    expect(out.masks).toHaveLength(1);
    expect(out.masks[0]!.label).toBeNull();
    expect(SegmentRequest.safeParse({ ...seg, labels: [] }).success).toBe(false);
  });
});
