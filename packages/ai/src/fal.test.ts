import { ProviderFeatures, SegmentRequest } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { aiAdapterNames } from './adapters';
import { FalAdapter, FAL_FEATURES, falBodies } from './fal';
import type { FetchLike } from './http';
import { encodePng } from './png';

/** ARD 03B: the fal SAM 3 segmentation skeleton, with a mocked fetch only (no network). */

const KEY = 'test-key-not-real';
const MASK = encodePng(100, 50, 1, new Uint8Array(100 * 50).fill(255));
const dataUri = `data:image/png;base64,${Buffer.from(MASK).toString('base64')}`;

const req = SegmentRequest.parse({
  capability: 'room_segment',
  model_id: 'fal-ai/sam-3/image',
  image: {
    file_id: '00000000-0000-4000-8000-000000000001',
    url: 'https://files.example/room.jpg?sig=1',
    mime: 'image/jpeg',
    width: 101,
    height: 51,
    sha256: 'c'.repeat(64),
  },
  labels: ['sofa', 'window'],
  points: [
    { x: 0.5, y: 0.5, positive: true },
    { x: 0, y: 1, positive: false },
  ],
  boxes: [{ x0: 0.1, y0: 0.2, x1: 0.3, y1: 0.4 }],
  max_masks: 3,
});

interface Seen {
  url: string;
  headers: Headers;
  body: Record<string, unknown> | null;
}

function stub(reply: unknown, status = 200, seen: Seen[] = [], media?: Uint8Array): FetchLike {
  return (url, init) => {
    seen.push({
      url,
      headers: new Headers(init.headers),
      body:
        typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null,
    });
    if (url.startsWith('https://v3.fal.media/'))
      return Promise.resolve(new Response(Buffer.from(media ?? MASK), { status: 200 }));
    return Promise.resolve(
      new Response(JSON.stringify(reply), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
}

describe('FalAdapter (ARD 03B)', () => {
  it('registers only with FAL_KEY', () => {
    expect(aiAdapterNames('staging', {})).toEqual([]);
    expect(aiAdapterNames('staging', { FAL_KEY: KEY })).toEqual(['fal']);
  });

  it('maps labels, points and boxes to the documented fields (one call per label, pixels)', () => {
    const bodies = falBodies(req);
    expect(bodies.map((b) => b.prompt)).toEqual(['sofa', 'window']);
    expect(bodies[0]).toMatchObject({
      image_url: 'https://files.example/room.jpg?sig=1',
      output_format: 'png',
      return_multiple_masks: true,
      max_masks: 3,
      include_scores: true,
      include_boxes: true,
      sync_mode: true,
      point_prompts: [
        { x: 50, y: 25, label: 1 },
        { x: 0, y: 50, label: 0 },
      ],
      box_prompts: [{ x_min: 10, y_min: 10, x_max: 30, y_max: 20 }],
    });
    const noLabel = falBodies({ ...req, labels: [] });
    expect(noLabel).toHaveLength(1);
    expect(noLabel[0]).not.toHaveProperty('prompt');
  });

  it('calls fal.run with the Key header and returns PNG masks with scores and boxes', async () => {
    const seen: Seen[] = [];
    const reply = {
      masks: [{ url: dataUri, width: 100, height: 50 }],
      scores: [0.8],
      boxes: [[0.5, 0.5, 0.2, 0.4]],
    };
    const out = await new FalAdapter(KEY, stub(reply, 200, seen)).segment(req);
    expect(seen[0]!.url).toBe('https://fal.run/fal-ai/sam-3/image');
    expect(seen[0]!.headers.get('authorization')).toBe(`Key ${KEY}`);
    expect(seen).toHaveLength(2);
    expect(out.masks).toHaveLength(2);
    expect(out.masks[0]).toMatchObject({ label: 'sofa', score: 0.8, width: 100, height: 50 });
    expect(out.masks[0]!.box).toEqual({ x0: 0.4, y0: 0.3, x1: 0.6, y1: 0.7 });
    expect(out.masks[1]!.label).toBe('window');
  });

  it('downloads a linked mask from a fal media host with a size cap, and refuses other hosts', async () => {
    const linked = { masks: [{ url: 'https://v3.fal.media/files/m.png' }] };
    const one = { ...req, labels: ['sofa'] };
    const out = await new FalAdapter(KEY, stub(linked)).segment(one);
    expect(out.masks[0]!.width).toBe(100);
    const huge = new Uint8Array(9 * 1024 * 1024);
    await expect(
      new FalAdapter(KEY, stub(linked, 200, [], huge)).segment(one),
    ).rejects.toMatchObject({
      kind: 'oversize',
    });
    const elsewhere = { masks: [{ url: 'https://evil.example/m.png' }] };
    await expect(new FalAdapter(KEY, stub(elsewhere)).segment(one)).rejects.toMatchObject({
      kind: 'refused',
      message: 'url_not_allowlisted',
    });
    const bigUri = `data:image/png;base64,${'A'.repeat(12 * 1024 * 1024)}`;
    await expect(
      new FalAdapter(KEY, stub({ masks: [{ url: bigUri }] })).segment(one),
    ).rejects.toMatchObject({ kind: 'oversize' });
  });

  it('maps statuses and refuses every other operation', async () => {
    await expect(
      new FalAdapter(KEY, stub({ detail: 'x' }, 422)).segment(req),
    ).rejects.toMatchObject({ kind: 'bad_request' });
    await expect(
      new FalAdapter(KEY, stub({ detail: 'x' }, 401)).segment(req),
    ).rejects.toMatchObject({ kind: 'refused' });
    const a = new FalAdapter(KEY);
    for (const p of [
      a.editImage({} as never),
      a.analyseImage({} as never),
      a.generateText({} as never),
    ])
      await expect(p).rejects.toMatchObject({ kind: 'refused', message: 'unsupported_operation' });
  });

  it('records the terms finding: trains_on_inputs is true (fal terms read 23 Nov 2026)', () => {
    const f = ProviderFeatures.parse(FAL_FEATURES);
    expect(f).toMatchObject({
      ops: ['segment'],
      mask: 'none',
      seed: false,
      max_refs: 0,
      n_per_call: 1,
      trains_on_inputs: true,
    });
    expect(f.terms_source).toContain('fal.ai/terms');
  });

  it('estimates USD 0.005 per request', () => {
    const e = new FalAdapter(KEY).estimate('segment', req);
    expect(e.paise).toBe(Math.ceil(2 * 0.005 * 95.71 * 100));
  });
});
