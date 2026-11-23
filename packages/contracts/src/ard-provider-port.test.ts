import { describe, expect, it } from 'vitest';
import {
  AiRoute,
  AiRunErrorCode,
  ImageEditRequest,
  INPUT_REJECTED_TEXT,
  PROVIDER_BAD_REQUEST_TEXT,
  ProviderFeatures,
  SegmentRequest,
} from './ai';

/** ARD 03B (contracts 0.117.0): provider port v2. */

const file = (role?: string, over: Record<string, unknown> = {}) => ({
  file_id: '00000000-0000-4000-8000-000000000001',
  url: 'https://files.example/a.png',
  mime: 'image/png',
  width: 800,
  height: 600,
  sha256: 'a'.repeat(64),
  ...(role ? { role } : {}),
  ...over,
});

const base = {
  capability: 'room_edit',
  model_id: 'gpt-image-2',
  prompt_version: 'p1',
  instruction: 'Paint the wall sage green.',
  images: [file('base'), file('reference_colour')],
  concepts: 1,
};

describe('ImageEditRequest v2', () => {
  it('accepts role-tagged images with one room or base image first', () => {
    expect(ImageEditRequest.safeParse(base).success).toBe(true);
    expect(
      ImageEditRequest.safeParse({ ...base, images: [file('room'), file('product')] }).success,
    ).toBe(true);
  });

  it('refuses a missing role, a reference first, two base images, or more than 8 images', () => {
    expect(ImageEditRequest.safeParse({ ...base, images: [file()] }).success).toBe(false);
    expect(
      ImageEditRequest.safeParse({ ...base, images: [file('product'), file('room')] }).success,
    ).toBe(false);
    expect(
      ImageEditRequest.safeParse({ ...base, images: [file('room'), file('base')] }).success,
    ).toBe(false);
    const nine = [file('room'), ...Array.from({ length: 8 }, () => file('reference_style'))];
    expect(ImageEditRequest.safeParse({ ...base, images: nine }).success).toBe(false);
  });

  it('takes a PNG mask of the first image size only', () => {
    expect(ImageEditRequest.safeParse({ ...base, mask: file() }).success).toBe(true);
    expect(
      ImageEditRequest.safeParse({ ...base, mask: file(undefined, { mime: 'image/jpeg' }) })
        .success,
    ).toBe(false);
    expect(
      ImageEditRequest.safeParse({ ...base, mask: file(undefined, { width: 801 }) }).success,
    ).toBe(false);
    expect(ImageEditRequest.safeParse({ ...base, mask: file('base') }).success).toBe(false);
  });

  it('bounds the seed and output, and keeps options a closed list', () => {
    expect(ImageEditRequest.safeParse({ ...base, seed: 0 }).success).toBe(true);
    expect(ImageEditRequest.safeParse({ ...base, seed: 2147483647 }).success).toBe(true);
    expect(ImageEditRequest.safeParse({ ...base, seed: 2147483648 }).success).toBe(false);
    expect(ImageEditRequest.safeParse({ ...base, seed: -1 }).success).toBe(false);
    expect(ImageEditRequest.safeParse({ ...base, seed: 1.5 }).success).toBe(false);
    expect(
      ImageEditRequest.safeParse({
        ...base,
        output: { aspect: '16:9', long_edge: 2048, format: 'png' },
      }).success,
    ).toBe(true);
    expect(ImageEditRequest.safeParse({ ...base, output: { long_edge: 511 } }).success).toBe(false);
    expect(ImageEditRequest.safeParse({ ...base, output: { aspect: '5:4' } }).success).toBe(false);
    expect(
      ImageEditRequest.safeParse({ ...base, options: { quality: 'high', moderation: 'low' } })
        .success,
    ).toBe(true);
    expect(ImageEditRequest.safeParse({ ...base, options: { style: 'vivid' } }).success).toBe(
      false,
    );
    expect(ImageEditRequest.safeParse({ ...base, options: { quality: 'max' } }).success).toBe(
      false,
    );
  });
});

describe('SegmentRequest', () => {
  const seg = { capability: 'room_segment', model_id: 'fal-ai/sam-3/image', image: file() };
  it('needs at least one of labels, points or boxes', () => {
    expect(SegmentRequest.safeParse(seg).success).toBe(false);
    expect(SegmentRequest.safeParse({ ...seg, labels: ['sofa'] }).success).toBe(true);
    expect(
      SegmentRequest.safeParse({ ...seg, points: [{ x: 0.5, y: 0.5, positive: true }] }).success,
    ).toBe(true);
    expect(
      SegmentRequest.safeParse({ ...seg, boxes: [{ x0: 0, y0: 0, x1: 1, y1: 1 }] }).success,
    ).toBe(true);
  });
  it('bounds labels, points, boxes and max_masks', () => {
    expect(SegmentRequest.safeParse({ ...seg, labels: ['x'.repeat(41)] }).success).toBe(false);
    expect(SegmentRequest.safeParse({ ...seg, labels: Array(9).fill('a') }).success).toBe(false);
    expect(
      SegmentRequest.safeParse({ ...seg, points: [{ x: 1.2, y: 0, positive: true }] }).success,
    ).toBe(false);
    expect(SegmentRequest.safeParse({ ...seg, labels: ['a'], max_masks: 33 }).success).toBe(false);
    expect(SegmentRequest.parse({ ...seg, labels: ['a'] }).max_masks).toBe(8);
  });
});

describe('features, routes and error codes', () => {
  it('ProviderFeatures is strict and dates the terms reading', () => {
    const f = {
      ops: ['editImage'],
      mask: 'guidance',
      seed: false,
      max_refs: 4,
      aspects: ['1:1'],
      max_long_edge: 1536,
      n_per_call: 4,
      trains_on_inputs: false,
      terms_source: 'https://example.test/terms',
      terms_read: '2026-11-23',
    };
    expect(ProviderFeatures.safeParse(f).success).toBe(true);
    expect(ProviderFeatures.safeParse({ ...f, terms_read: '23 Nov 2026' }).success).toBe(false);
    expect(ProviderFeatures.safeParse({ ...f, extra: 1 }).success).toBe(false);
  });

  it('AiRoute accepts an optional fallback_model_id; old routes still parse', () => {
    const r = { primary: 'gemini', model_id: 'gemini-nano-banana-2.1', region: 'global' };
    expect(AiRoute.safeParse(r).success).toBe(true);
    expect(
      AiRoute.safeParse({ ...r, fallback: 'openai-image', fallback_model_id: 'gpt-image-2' })
        .success,
    ).toBe(true);
  });

  it('has the two new run error codes with plain copy, and keeps STALE_RUN', () => {
    expect(AiRunErrorCode.options).toEqual(
      expect.arrayContaining(['PROVIDER_BAD_REQUEST', 'INPUT_REJECTED', 'STALE_RUN']),
    );
    expect(PROVIDER_BAD_REQUEST_TEXT).toBe(
      'Something in this request did not work. Please try again.',
    );
    expect(INPUT_REJECTED_TEXT).toBe(
      'The image service could not use this photo. Try another photo.',
    );
  });
});
