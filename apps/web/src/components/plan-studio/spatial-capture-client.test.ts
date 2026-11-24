import { describe, expect, it } from 'vitest';
import { readServerCapture, saveServerCapture, uploadPlanImage } from './spatial-capture-client';

/**
 * SI-003 server path (client): read and save the confirm-geometry record, and upload the plan image
 * as a private `plan_input` file through the files pipeline. A recording fake fetcher stands in for
 * the API and storage (the live upload needs the environment).
 */

const PLAN = '11111111-1111-4111-8111-111111111111';
const FILE = '22222222-2222-4222-8222-222222222222';
const state = {
  scaleSet: true,
  boundariesConfirmed: true,
  roomTypesConfirmed: false,
  entranceConfirmed: false,
};
const record = {
  plan_id: PLAN,
  stored: true,
  state,
  file_id: null,
  updated_at: '2026-11-23T00:00:00.000Z',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface Call {
  url: string;
  init: RequestInit;
}

function recorder(answer: (url: string) => Response) {
  const calls: Call[] = [];
  const fetcher = ((url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    return Promise.resolve(answer(url));
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}

const bodyOf = (c: Call | undefined): unknown => JSON.parse(c?.init.body as string);

describe('spatial capture client (SI-003 server)', () => {
  it('reads the stored record', async () => {
    const { fetcher, calls } = recorder(() => json(record));
    const rec = await readServerCapture(PLAN, fetcher);
    expect(rec?.stored).toBe(true);
    expect(calls[0]?.url).toBe(`/api/v1/plans/${PLAN}/spatial-capture`);
  });

  it('saves the state and leaves the stored upload alone unless a file is given', async () => {
    const { fetcher, calls } = recorder(() => json(record));
    await saveServerCapture(PLAN, state, undefined, fetcher);
    expect(calls[0]?.init.method).toBe('PUT');
    expect(bodyOf(calls[0])).toEqual({ state });
    await saveServerCapture(PLAN, state, FILE, fetcher);
    expect(bodyOf(calls[1])).toEqual({ state, file_id: FILE });
  });

  it('uploads an image as plan_input: create, storage post, complete', async () => {
    const { fetcher, calls } = recorder((url) => {
      if (url === '/api/v1/files')
        return json(
          {
            file_id: FILE,
            upload: {
              url: 'https://storage.example/upload',
              fields: { key: 'incoming/x' },
              expires_at: '2026-11-23T00:10:00.000Z',
            },
          },
          201,
        );
      if (url === 'https://storage.example/upload') return new Response(null, { status: 204 });
      return json({
        file_id: FILE,
        purpose: 'plan_input',
        scan_status: 'pending',
        moderation_status: 'not_applicable',
        exif_stripped: false,
        ready: false,
        width: null,
        height: null,
      });
    });
    const blob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
    const id = await uploadPlanImage(blob, fetcher);
    expect(calls.map((c) => `${c.init.method ?? 'GET'} ${c.url}`)).toEqual([
      'POST /api/v1/files',
      'POST https://storage.example/upload',
      `POST /api/v1/files/${FILE}/complete`,
    ]);
    expect((bodyOf(calls[0]) as { purpose: string }).purpose).toBe('plan_input');
    expect(id).toBe(FILE);
  });

  it('refuses anything that is not an image (a PDF is rasterised in the browser first)', async () => {
    const { fetcher, calls } = recorder(() => json({}));
    const pdf = new Blob(['%PDF-1.7'], { type: 'application/pdf' });
    expect(await uploadPlanImage(pdf, fetcher)).toBeNull();
    expect(calls).toHaveLength(0);
  });
});
