// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { runPhotoIntake, uploadAndCheck } from './photo-intake';

/** ARD 04A: the shared photo intake. Every answer is a TEST FIXTURE shaped like the API's. */

const FILE = '00000000-0000-4000-8000-0000000c0001';
const SET = '00000000-0000-4000-8000-0000000c0002';

beforeAll(() => {
  if (typeof Blob.prototype.arrayBuffer !== 'function') {
    Blob.prototype.arrayBuffer = function arrayBuffer(this: Blob) {
      return new Promise<ArrayBuffer>((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result as ArrayBuffer);
        r.readAsArrayBuffer(this);
      });
    };
  }
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const json = (status: number, body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  );
const photo = () => new File([new Uint8Array([1, 2, 3])], 'room.jpg', { type: 'image/jpeg' });

function api(check: () => Promise<Response>) {
  return vi.fn((url: string) => {
    if (url === '/api/v1/files')
      return json(201, {
        file_id: FILE,
        upload: {
          url: 'https://bucket.test-fixture.example/up',
          fields: { key: 'k' },
          expires_at: '2026-11-23T11:00:00.000Z',
        },
      });
    if (url.startsWith('https://bucket'))
      return Promise.resolve(new Response(null, { status: 204 }));
    if (url.endsWith('/complete'))
      return json(200, {
        file_id: FILE,
        purpose: 'ai_input',
        scan_status: 'clean',
        moderation_status: 'not_applicable',
        exif_stripped: true,
        ready: true,
        width: 1600,
        height: 1200,
      });
    if (url === '/api/v1/ai/room-photos') return check();
    if (url === '/api/v1/rooms/photo-sets')
      return json(201, {
        id: SET,
        photos: [
          { file_id: FILE, position: 0, is_main: true, width: 1600, height: 1200, warnings: [] },
        ],
        reading_run_id: null,
        created_at: '2026-11-23T10:00:00.000Z',
      });
    return json(404, { error: { code: 'NOT_FOUND', message: 'x', details: {}, request_id: 'r' } });
  });
}

describe('photo intake', () => {
  it('a photo still being scanned is checked once more, then saved as a room', async () => {
    let n = 0;
    const f = api(() =>
      n++ === 0
        ? json(422, {
            error: {
              code: 'AI_PHOTO_UNCLEAR',
              message: 'x',
              details: { reason: 'still_checking' },
              request_id: 'r',
            },
          })
        : json(200, { file_id: FILE, result: 'ok', reasons: [] }),
    );
    vi.stubGlobal('fetch', f);
    const phases: string[] = [];
    const r = await runPhotoIntake(photo(), { retryMs: 1, onPhase: (p) => phases.push(p) });
    expect(r).toEqual({ ok: true, fileId: FILE, setId: SET, warnings: [] });
    expect(n).toBe(2);
    expect(phases).toEqual(['uploading', 'checking', 'saving']);
  });

  it('a refusal stops with its reason; warnings come back for the person to choose', async () => {
    vi.stubGlobal(
      'fetch',
      api(() =>
        json(422, {
          error: {
            code: 'AI_PHOTO_REFUSED',
            message: 'x',
            details: { reason: 'person' },
            request_id: 'r',
          },
        }),
      ),
    );
    expect(await uploadAndCheck(photo(), { retryMs: 1 })).toEqual({
      ok: false,
      kind: 'refused',
      result: 'person',
    });
    vi.stubGlobal(
      'fetch',
      api(() => json(200, { file_id: FILE, result: 'warn', reasons: ['too_dark'] })),
    );
    expect(await uploadAndCheck(photo(), { retryMs: 1 })).toEqual({
      ok: true,
      fileId: FILE,
      warnings: ['too_dark'],
    });
  });

  it('with a progress callback the storage post goes by XMLHttpRequest and reports real percentages', async () => {
    const sent: string[] = [];
    class FakeXhr {
      upload: {
        onprogress:
          ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null;
      } = {
        onprogress: null,
      };
      status = 0;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;
      open(_m: string, url: string) {
        sent.push(url);
      }
      send() {
        this.upload.onprogress?.({ lengthComputable: true, loaded: 25, total: 100 });
        this.upload.onprogress?.({ lengthComputable: true, loaded: 100, total: 100 });
        this.status = 204;
        this.onload?.();
      }
      abort() {
        this.onabort?.();
      }
    }
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
    const f = api(() => json(200, { file_id: FILE, result: 'ok', reasons: [] }));
    vi.stubGlobal('fetch', f);
    const seen: number[] = [];
    const r = await uploadAndCheck(photo(), { onProgress: (p) => seen.push(p) });
    expect(r.ok).toBe(true);
    expect(seen).toEqual([25, 100]);
    expect(sent).toEqual(['https://bucket.test-fixture.example/up']);
    expect(f.mock.calls.map((c) => String(c[0]))).not.toContain(
      'https://bucket.test-fixture.example/up',
    );
  });
});
