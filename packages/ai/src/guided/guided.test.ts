import { createHash } from 'node:crypto';
import type {
  AiOperation,
  AiProvider,
  CostEstimate,
  ImageEditRequest,
  ImageResult,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { FakeAdapter } from '../fake';
import { GeminiAdapter, GEMINI_FEATURES } from '../gemini';
import { OPENAI_IMAGE_FEATURES } from '../openai-image';
import { decodePng, encodePng } from '../png';
import { rasteriseLines, type ReferenceLine } from '../image-metrics/line-alignment';
import { ARMS, armInstruction, knowledgeFor, type GuideRoom } from './arms';
import { guideAspect, guideImage, guideSize, type LineDrawing } from './guide-image';
import {
  GUIDE_INPUT_ORIGIN,
  guideFetch,
  guidedImageSwitch,
  guidedRequest,
  IE_GUIDED_IMAGE_FLAG,
} from './request';
import { IE_M5_ENVELOPE_PAISE, reportMarkdown, runArms } from './runner';

/** A one-point room drawn at any size: back wall, corners, and a door in the back wall. */
function boxDrawing(size: { width_px: number; height_px: number }): LineDrawing {
  const { width_px: w, height_px: h } = size;
  const L = (kind: string, x1: number, y1: number, x2: number, y2: number): ReferenceLine => ({
    kind,
    x1: x1 * w,
    y1: y1 * h,
    x2: x2 * w,
    y2: y2 * h,
  });
  return {
    width_px: w,
    height_px: h,
    lines: [
      L('wall', 0.25, 0.25, 0.75, 0.25),
      L('wall', 0.75, 0.25, 0.75, 0.75),
      L('wall', 0.75, 0.75, 0.25, 0.75),
      L('wall', 0.25, 0.75, 0.25, 0.25),
      L('wall', 0.25, 0.25, 0.02, 0.02),
      L('wall', 0.75, 0.25, 0.98, 0.02),
      L('wall', 0.75, 0.75, 0.98, 0.98),
      L('wall', 0.25, 0.75, 0.02, 0.98),
      L('opening', 0.42, 0.75, 0.42, 0.4),
      L('opening', 0.42, 0.4, 0.58, 0.4),
      L('opening', 0.58, 0.4, 0.58, 0.75),
    ],
  };
}

const room = (id: string): GuideRoom => ({
  id,
  room_class: 'Master bedroom',
  room_type: 'master_bedroom',
  width_mm: 4_000,
  depth_mm: 3_700,
  wall_height_mm: 3_000,
  doors: 1,
  windows: 0,
  camera_note: 'eye level (1.5 m), looking at the door',
  draw: boxDrawing,
});

const ON = { APP_ENV: 'test', [IE_GUIDED_IMAGE_FLAG]: 'on' };
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

describe('IE-M5 step 2: the guide image', () => {
  it('picks 3:2 on both image adapters and sizes it at the 1K long edge', () => {
    expect(guideAspect(GEMINI_FEATURES)).toBe('3:2');
    expect(guideAspect(OPENAI_IMAGE_FEATURES)).toBe('3:2');
    expect(guideAspect({ aspects: ['1:1', '4:3', '16:9'] })).toBe('4:3');
    expect(guideSize('3:2')).toEqual({ width_px: 1024, height_px: 683 });
  });

  it('is deterministic: the same drawing gives the same PNG bytes and sha256', () => {
    const a = guideImage(boxDrawing, GEMINI_FEATURES);
    const b = guideImage(boxDrawing, GEMINI_FEATURES);
    expect(a.sha256).toBe(b.sha256);
    expect(Buffer.from(a.png).equals(Buffer.from(b.png))).toBe(true);
    expect(a.sha256).toBe(sha(a.png));
    const d = decodePng(a.png);
    expect([d.width, d.height]).toEqual([1024, 683]);
    // Dark lines on white: the pixel under a wall line is black, the middle of the room is white.
    const px = (x: number, y: number) => d.rgba[(y * d.width + x) * 4]!;
    expect(px(512, Math.round(0.25 * 683))).toBe(0);
    expect(px(300, 300)).toBe(255);
    // A different drawing gives a different image.
    const moved = guideImage(
      (s) => ({ ...boxDrawing(s), lines: boxDrawing(s).lines.slice(1) }),
      GEMINI_FEATURES,
    );
    expect(moved.sha256).not.toBe(a.sha256);
  });
});

describe('IE-M5 step 2: the guided request and its switch', () => {
  it('is off unless the flag is on, and refused in production', () => {
    expect(guidedImageSwitch({})).toEqual({ on: false, reason: 'switch_off' });
    expect(guidedImageSwitch({ [IE_GUIDED_IMAGE_FLAG]: 'yes' }).on).toBe(false);
    expect(guidedImageSwitch(ON)).toEqual({ on: true });
    expect(guidedImageSwitch({ ...ON, APP_ENV: 'staging' })).toEqual({ on: true });
    // Staging only: the flag with no APP_ENV, or an unknown one, stays off.
    expect(guidedImageSwitch({ [IE_GUIDED_IMAGE_FLAG]: 'on' })).toEqual({
      on: false,
      reason: 'environment_not_allowed',
    });
    expect(guidedImageSwitch({ ...ON, APP_ENV: 'preview' }).on).toBe(false);
    expect(guidedImageSwitch({ ...ON, APP_ENV: 'production' })).toEqual({
      on: false,
      reason: 'production_refused',
    });
    const guide = guideImage(boxDrawing, GEMINI_FEATURES);
    const input = { model_id: 'm', instruction: 'x', guide, long_edge: 1024 };
    expect(() => guidedRequest(guidedImageSwitch({}), input)).toThrow('guided_image_off');
  });

  it('sends the drawing as the base of a plan_render edit at the guide aspect', () => {
    const guide = guideImage(boxDrawing, GEMINI_FEATURES);
    const c = guidedRequest(guidedImageSwitch(ON), {
      model_id: 'm',
      instruction: 'Words.',
      guide,
      long_edge: 1024,
    });
    expect(c.op).toBe('editImage');
    const req = c.req as ImageEditRequest;
    expect(req.capability).toBe('plan_render');
    expect(req.images).toHaveLength(1);
    expect(req.images[0]!.role).toBe('base');
    expect(req.images[0]!.sha256).toBe(guide.sha256);
    expect(req.output).toEqual({ aspect: '3:2', long_edge: 1024, format: 'png' });
    expect(req.instruction).toContain('Keep every wall');
  });

  it('serves the guide bytes from memory and passes other URLs through', async () => {
    const guide = guideImage(boxDrawing, GEMINI_FEATURES);
    const seen: string[] = [];
    const f = guideFetch(new Map([[guide.sha256, guide.png]]), (url) => {
      seen.push(url);
      return Promise.resolve(new Response('upstream'));
    });
    const r = await f(`${GUIDE_INPUT_ORIGIN}/${guide.sha256}.png`, { method: 'GET' });
    expect(sha(new Uint8Array(await r.arrayBuffer()))).toBe(guide.sha256);
    expect((await f(`${GUIDE_INPUT_ORIGIN}/${'0'.repeat(64)}.png`, {})).status).toBe(404);
    await f('https://example.test/x', {});
    expect(seen).toEqual(['https://example.test/x']);
  });
});

describe('IE-M5 step 2: the guide on the wire (Gemini adapter, stub network, no spend)', () => {
  it('puts the guide PNG in the generateContent body as the edit image', async () => {
    const guide = guideImage(boxDrawing, GEMINI_FEATURES);
    const bodies: string[] = [];
    const reply = {
      candidates: [
        {
          content: {
            parts: [
              {
                inlineData: {
                  mimeType: 'image/png',
                  data: Buffer.from(guide.png).toString('base64'),
                },
              },
            ],
          },
          finishReason: 'STOP',
        },
      ],
    };
    const net = (_url: string, init: RequestInit) => {
      bodies.push(typeof init.body === 'string' ? init.body : '');
      return Promise.resolve(
        new Response(JSON.stringify(reply), { headers: { 'content-type': 'application/json' } }),
      );
    };
    const gemini = new GeminiAdapter(
      'test-key',
      guideFetch(new Map([[guide.sha256, guide.png]]), net),
    );
    const c = guidedRequest(guidedImageSwitch(ON), {
      model_id: 'gemini-nano-banana-2.1',
      instruction: 'Words.',
      guide,
      long_edge: 1024,
    });
    const res = await gemini.editImage(c.req as ImageEditRequest);
    expect(res.notes).not.toContain('guide_dropped');
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toContain(Buffer.from(guide.png).toString('base64'));
    expect(bodies[0]).toContain('Keep every wall');
  });
});

describe('IE-M5 step 2: the arm words', () => {
  it('A is the seed 073 words; B adds the brief; C adds knowledge; F has both', () => {
    const r = room('r');
    const by = (id: string) => ARMS.find((a) => a.id === id)!;
    const a = armInstruction(by('A'), r);
    expect(a.startsWith('A realistic photograph of an interior in an Indian home')).toBe(true);
    expect(a).not.toContain('Floor:');
    expect(armInstruction(by('B'), r)).toContain('Floor: about 4.0 m by 3.7 m');
    expect(armInstruction(by('C'), r)).toContain('<tatva_knowledge>');
    expect(armInstruction(by('E'), r)).toBe(a);
    const f = armInstruction(by('F'), r);
    expect(f).toContain('Floor:');
    expect(f).toContain('<tatva_knowledge>');
    expect(f.length).toBeLessThan(3_500);
    expect(knowledgeFor('master_bedroom').length).toBeGreaterThan(0);
    expect(knowledgeFor('other')).toEqual([]);
  });
});

/** The fake adapter with a price, so the cap has something to count. */
function priced(paisePerCall: number): AiProvider {
  const fake = new FakeAdapter();
  return Object.assign(Object.create(Object.getPrototypeOf(fake) as object) as AiProvider, fake, {
    estimate: (_op: AiOperation): CostEstimate => ({ paise: paisePerCall, basis: 'test price' }),
  });
}

/** A test adapter that returns the guide it was sent (an ideal model) for edits. */
function echo(guides: Map<string, Uint8Array>): AiProvider {
  const fake = new FakeAdapter();
  const self = Object.assign(
    Object.create(Object.getPrototypeOf(fake) as object) as AiProvider,
    fake,
  );
  return Object.assign(self, {
    editImage: (req: ImageEditRequest): Promise<ImageResult> => {
      const img = req.images[0]!;
      const bytes = guides.get(img.sha256)!;
      return Promise.resolve({
        concepts: [{ bytes, mime: 'image/png', width: img.width, height: img.height }],
        usage: { tokens_in: 0, tokens_out: 0, images_out: 1 },
        provider: 'fake',
        model_id: req.model_id,
        region: 'local',
        latency_ms: 0,
        notes: [],
        seed_used: null,
      });
    },
  });
}

// Each test runs whole arms over the corpus with the fake adapter (about 1 to 4 s on a laptop, over
// 5 s on a shared CI runner, which is vitest's default). The assertions are unchanged.
describe('IE-M5 step 2: the arm runner', { timeout: 30_000 }, () => {
  it('produces a well-formed report with the fake adapter; D is skipped; no pass mark', async () => {
    const report = await runArms({
      provider: new FakeAdapter(),
      model_id: 'fake-image-1',
      rooms: [room('r1'), room('r2')],
      env: ON,
      generated_at: '2026-12-02T00:00:00.000Z',
    });
    expect(report.mode).toBe('fake');
    expect(report.pass_mark).toBeNull();
    expect(report.spent_paise_estimate).toBe(0);
    expect(report.stopped_by_cap).toBe(false);
    expect(report.aspect).toBe('3:2');
    expect(report.arms.find((a) => a.id === 'D')).toMatchObject({
      status: 'skipped',
      reason: expect.stringContaining('D-VD-01'),
    });
    expect(report.arms.filter((a) => a.status === 'run').map((a) => a.id)).toEqual([
      'A',
      'B',
      'C',
      'E',
      'F',
    ]);
    expect(report.rooms).toHaveLength(2);
    for (const r of report.rooms) {
      expect(r.guide_sha256).toMatch(/^[0-9a-f]{64}$/);
      // The control (the drawing scored against itself) is high; its chance baseline is lower.
      expect(r.control.wall!.recall).toBeGreaterThan(0.9);
      expect(r.control.wall!.shifted_recall).toBeLessThan(r.control.wall!.recall);
      for (const row of r.rows.filter((x) => x.status === 'run')) {
        expect(row.pictures_requested).toBe(1);
        expect(row.pictures).toHaveLength(1);
        expect(row.model_id).toBe('fake-image-1');
        expect(row.cost_paise).toBe(0);
        expect(['scored', 'not_scored']).toContain(row.pictures[0]!.status);
        if (row.pictures[0]!.status === 'scored') {
          expect(row.kinds.wall!.samples).toBeGreaterThan(0);
          expect(row.kinds.wall!.recall).toBeGreaterThanOrEqual(0);
          expect(row.kinds.wall!.shifted_recall).toBeGreaterThanOrEqual(0);
        }
      }
      expect(r.rows.find((x) => x.arm === 'E')!.op).toBe('editImage');
      expect(r.rows.find((x) => x.arm === 'A')!.op).toBe('generateImage');
    }
    // Same inputs, same report (the fake is deterministic).
    const again = await runArms({
      provider: new FakeAdapter(),
      model_id: 'fake-image-1',
      rooms: [room('r1'), room('r2')],
      env: ON,
      generated_at: '2026-12-02T00:00:00.000Z',
    });
    expect(again).toEqual(report);
    const md = reportMarkdown(report);
    expect(md).toContain('| r1 | A |');
    expect(md).toContain('Arm D (Multimodal retrieval) skipped');
    expect(md).toContain('No pass mark');
    expect(md).not.toMatch(/\bbetter\b|\bpass(es|ed)\b/i);
  });

  it('reports guided arms as skipped while the switch is off', async () => {
    const report = await runArms({
      provider: new FakeAdapter(),
      model_id: 'fake-image-1',
      rooms: [room('r1')],
      env: { APP_ENV: 'test' },
    });
    expect(report.guided_switch).toBe('switch_off');
    for (const id of ['E', 'F'])
      expect(report.arms.find((a) => a.id === id)).toMatchObject({
        status: 'skipped',
        reason: 'guided_image_off:switch_off',
      });
  });

  it('the guide reaches the adapter: an echo adapter scores near the control on E', async () => {
    const guides = new Map<string, Uint8Array>();
    const report = await runArms({
      provider: echo(guides),
      model_id: 'echo',
      rooms: [room('r1')],
      arms: ['A', 'E'],
      env: ON,
      guides,
    });
    const e = report.rooms[0]!.rows.find((r) => r.arm === 'E')!;
    expect(e.pictures[0]!.status).toBe('scored');
    expect(e.kinds.wall!.recall).toBeGreaterThan(0.9);
    expect(e.kinds.opening!.recall).toBeGreaterThan(0.9);
    expect(e.kinds.wall!.shifted_recall).toBeLessThan(e.kinds.wall!.recall);
  });

  it('a dropped guide is "not delivered", never a score', async () => {
    const fake = new FakeAdapter();
    const dropper = Object.assign(Object.create(Object.getPrototypeOf(fake) as object), fake, {
      editImage: async (req: ImageEditRequest) => ({
        ...(await fake.editImage(req)),
        notes: ['guide_dropped'],
      }),
    }) as AiProvider;
    const report = await runArms({
      provider: dropper,
      model_id: 'm',
      rooms: [room('r1')],
      arms: ['E'],
      env: ON,
    });
    const e = report.rooms[0]!.rows[0]!;
    expect(e.pictures[0]).toMatchObject({ status: 'not_scored', reason: 'guide_not_delivered' });
    expect(e.pictures_scored).toBe(0);
    expect(e.kinds.wall).toBeNull();
  });

  it('the cap stops the run before a room that would pass it, and rooms stay whole', async () => {
    let calls = 0;
    const p = priced(100);
    const counted = Object.assign(p, {
      generateImage: async (...a: Parameters<NonNullable<AiProvider['generateImage']>>) => {
        calls++;
        return new FakeAdapter().generateImage(...a);
      },
      editImage: async (req: ImageEditRequest) => {
        calls++;
        return new FakeAdapter().editImage(req);
      },
    });
    // Five arms run per room at 100 paise each: 500 per room. A cap of 1,200 allows two rooms.
    const report = await runArms({
      provider: counted,
      model_id: 'priced',
      rooms: [room('r1'), room('r2'), room('r3')],
      env: ON,
      real: true,
      max_paise: 1_200,
    });
    expect(report.stopped_by_cap).toBe(true);
    expect(report.spent_paise_estimate).toBe(1_000);
    expect(calls).toBe(10);
    const r3 = report.rooms[2]!;
    expect(r3.rows.filter((r) => r.status === 'run')).toHaveLength(0);
    expect(r3.rows.filter((r) => r.status === 'not_run_cap')).toHaveLength(5);
    expect(reportMarkdown(report)).toContain('STOPPED BY CAP');
  });

  it('refuses a real adapter without --real, a real run without a cap, and a cap over the envelope', async () => {
    const base = { model_id: 'm', rooms: [room('r1')], env: ON };
    await expect(runArms({ ...base, provider: priced(1) })).resolves.toBeTruthy(); // named fake
    const real = Object.assign(priced(1), { name: 'gemini' });
    await expect(runArms({ ...base, provider: real })).rejects.toThrow('real_flag_required');
    await expect(runArms({ ...base, provider: real, real: true })).rejects.toThrow(
      'max_paise_required',
    );
    await expect(
      runArms({ ...base, provider: real, real: true, max_paise: IE_M5_ENVELOPE_PAISE + 1 }),
    ).rejects.toThrow('max_paise_over_envelope');
  });

  it('records an unreadable picture as not scored, with its reason', async () => {
    const report = await runArms({
      provider: new FakeAdapter(),
      model_id: 'fake-image-1',
      rooms: [room('r1')],
      arms: ['A'],
      env: ON,
      decode: () => null,
    });
    const a = report.rooms[0]!.rows[0]!;
    expect(a.pictures[0]).toMatchObject({ status: 'not_scored', reason: 'undecodable:image/png' });
  });

  it('a picture at another aspect is not scored (aspect_mismatch)', async () => {
    const square = encodePng(64, 64, 1, rasteriseLines([], 64, 64).data);
    const fake = new FakeAdapter();
    const sq = Object.assign(Object.create(Object.getPrototypeOf(fake) as object), fake, {
      generateImage: () =>
        Promise.resolve({
          concepts: [{ bytes: square, mime: 'image/png', width: 64, height: 64 }],
          usage: { tokens_in: 0, tokens_out: 0, images_out: 1 },
          provider: 'fake',
          model_id: 'm',
          region: 'local',
          latency_ms: 0,
          notes: [],
          seed_used: null,
        }),
    }) as AiProvider;
    const report = await runArms({
      provider: sq,
      model_id: 'm',
      rooms: [room('r1')],
      arms: ['A'],
      env: ON,
    });
    expect(report.rooms[0]!.rows[0]!.pictures[0]).toMatchObject({
      status: 'not_scored',
      reason: 'aspect_mismatch:64x64',
    });
  });
});
