// @vitest-environment jsdom
import type { AiRun, AiStatus, AppFeatures, Me } from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildCsp } from '@/lib/csp';
import { isNeverIndexed } from '@/proxy';
import { aiError, giveAiConsent, uploadRoomPhoto } from './ai-client';
import {
  EMPTY_ANSWERS,
  briefBody,
  briefMissing,
  browserCheck,
  helperCards,
  hubPanel,
  latestVersion,
  needsConsent,
  photoResultFrom,
  readAnalysis,
  readMoodboard,
  aiErrorView,
  formatDay,
  runOutcome,
  sectionValue,
  usageLevel,
} from './ai-model';
import type { AiContext } from './AiFrame';
import { AiFrame } from './AiFrame';
import { HubBody } from './AiHub';
import { BriefView } from './BriefView';
import { AI_TAG, BRIEF, FRAME, HELPER, MOODBOARD, READING, stateCopy } from './copy';
import { MoodboardView } from './MoodboardView';
import { ErrorView, UsageLine } from './parts';
import { AI_HUB_PATH, newBriefFromReading, routeId } from './paths';
import { pollRun } from './RoomReader';
import { BriefForm } from './BriefForm';
import { RoomReader } from './RoomReader';
import { RoomReading } from './RoomReading';

/**
 * Web AI helpers: the flag and status rules, the API client (upload, consent), and the pages'
 * states. Every brief, moodboard and room reading below is a TEST FIXTURE shaped like the API's
 * answer; nothing here is real AI output.
 */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RUN_ID = '00000000-0000-4000-8000-0000000a1001';
const NOTICE = '00000000-0000-4000-8000-0000000a1002';
const FILE_ID = '00000000-0000-4000-8000-0000000a1003';

/** jsdom 20's File has no arrayBuffer(); the browser's does. */
const fileOf = (bytes: Uint8Array, name: string, type: string) =>
  Object.assign(new File([bytes.slice().buffer], name, { type }), {
    arrayBuffer: () => Promise.resolve(bytes.slice().buffer),
  });

const json = (status: number, body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
const empty = (status: number) => Promise.resolve(new Response(null, { status }));
const fail = (status: number, code: string, details: Record<string, unknown> = {}) =>
  json(status, { error: { code, message: code, details, request_id: 'r' } });

const features = (flags: Record<string, 'on' | 'off' | 'not_set_up'>): AppFeatures => ({
  flags: Object.fromEntries(Object.entries(flags).map(([k, state]) => [k, { state, missing: [] }])),
});

const status = (over: Partial<AiStatus> = {}): AiStatus => ({
  enabled: true,
  paused: false,
  consent: {
    required: false,
    given_at: '2026-11-20T10:00:00.000Z',
    notice_id: NOTICE,
    notice_version: '1',
  },
  active_run_id: null,
  capabilities: {
    room_analysis: { enabled: true },
    design_brief: { enabled: true },
    moodboard: { enabled: true },
  },
  data_processing_regions: ['global'],
  ...over,
});

const ALL_ON = features({
  ai: 'on',
  room_upload: 'on',
  photo_analysis: 'on',
  design_brief: 'on',
  moodboard: 'on',
  ai_redesign: 'not_set_up',
  plan_ai: 'on',
  professional_workflows: 'on',
});

const run = (over: Partial<AiRun>): AiRun => ({
  id: RUN_ID,
  capability: 'design_brief',
  status: 'done',
  created_at: '2026-11-22T10:00:00.000Z',
  kept_count: 0,
  cover_output_id: null,
  progress: { stage: 'storing' },
  output: null,
  outputs: [],
  provenance: {
    provider: 'test-fixture',
    model_id: 'test-fixture',
    region: 'global',
    prompt_version: 'p1',
    data_left_india: true,
  },
  error_code: null,
  finished_at: '2026-11-22T10:00:10.000Z',
  ...over,
});

const SECTIONS = {
  summary: 'TEST FIXTURE summary of a living room.',
  room_today: 'TEST FIXTURE room today.',
  direction: 'TEST FIXTURE direction.',
  must_keep: 'TEST FIXTURE sofa.',
  needs: 'TEST FIXTURE more storage.',
  timeline: 'Not stated',
  questions_for_professional: ['TEST FIXTURE question one?'],
};
const BRIEF_RUN = run({ output: { sections: SECTIONS, flags: { injection_suspected: false } } });

const ANALYSIS = {
  room_type: 'living',
  room_type_confidence: 'high',
  visible_furniture: ['coffee-table', 'sofa'],
  palette: ['#aabbcc', '#ddeeff'],
  current_style: ['modern'],
  lighting: ['daylight'],
  notes: ['TEST FIXTURE note'],
  refusal: null,
  warnings: [],
  contains_text: false,
  contains_document: false,
  flags: { injection_suspected: false },
};

const MOODBOARD_RUN = run({
  capability: 'moodboard',
  output: {
    colours: [
      { hex: '#112233', name: 'TEST Ink' },
      { hex: '#445566', name: 'TEST Slate' },
      { hex: '#778899', name: 'TEST Mist' },
      { hex: '#aabbcc', name: 'TEST Sky' },
    ],
    materials: ['teak', 'cane'],
    furniture_direction: ['low-seating', 'open-shelves'],
    one_line: 'TEST FIXTURE calm and light.',
    flags: { injection_suspected: false },
  },
});

const ME = {
  id: '00000000-0000-4000-8000-0000000a1004',
  active_role: 'homeowner',
  status: 'active',
  suspension: null,
} as unknown as Me;

const ctxOf = (over: Partial<AiContext> = {}): AiContext => ({
  me: ME,
  role: 'homeowner',
  suspended: false,
  features: ALL_ON,
  status: status(),
  statusFailed: false,
  reloadStatus: () => undefined,
  declined: false,
  withConsent: (a) => a(),
  openConsent: () => undefined,
  ...over,
});

describe('helper list follows the flags (helperCards)', () => {
  it('hides switched-off helpers and shows "not set up" without a link', () => {
    const cards = helperCards({ features: ALL_ON, status: status(), role: 'homeowner' });
    expect(cards.map((c) => [c.id, c.state])).toEqual([
      ['room', 'ready'],
      ['brief', 'ready'],
      ['moodboard', 'from_result'],
      ['redesign', 'not_set_up'],
      ['plan', 'in_plan_studio'],
    ]);
    expect(cards.find((c) => c.id === 'redesign')!.href).toBeNull();
    const off = helperCards({
      features: features({ ai: 'on', design_brief: 'on' }),
      status: status(),
      role: 'homeowner',
    });
    expect(off.map((c) => c.id)).toEqual(['brief']);
  });

  it('keeps room photos open while only reading is not set up (photos are saved)', () => {
    const cards = helperCards({
      features: features({ ai: 'on', room_upload: 'on', photo_analysis: 'not_set_up' }),
      status: status(),
      role: 'homeowner',
    });
    expect(cards[0]).toMatchObject({ id: 'room', state: 'not_set_up', href: '/studio/ai/room' });
    const noRooms = helperCards({
      features: features({ ai: 'on', photo_analysis: 'not_set_up' }),
      status: status(),
      role: 'homeowner',
    });
    expect(noRooms[0]).toMatchObject({ state: 'not_set_up', href: null });
  });

  it('paused, limit reached and professionals', () => {
    expect(
      helperCards({ features: ALL_ON, status: status({ paused: true }), role: 'homeowner' })[0]!
        .state,
    ).toBe('paused');
    const limited = status({
      capabilities: { design_brief: { enabled: true, remaining: 0 } },
    });
    expect(
      helperCards({ features: ALL_ON, status: limited, role: 'homeowner' }).find(
        (c) => c.id === 'brief',
      )!.state,
    ).toBe('limit_reached');
    const pro = helperCards({ features: ALL_ON, status: status(), role: 'professional' });
    expect(pro.find((c) => c.id === 'brief')!.state).toBe('homeowners_only');
    expect(pro.find((c) => c.id === 'pro')!.state).toBe('in_app');
  });

  it('the hub panel: suspended, not set up, paused, declined', () => {
    const base = { features: ALL_ON, status: status(), role: 'homeowner' as const };
    expect(hubPanel({ ...base, suspended: true, declined: false })).toBe('account_restricted');
    expect(
      hubPanel({
        ...base,
        features: features({ ai: 'on', photo_analysis: 'not_set_up' }),
        suspended: false,
        declined: false,
      }),
    ).toBe('not_set_up');
    expect(
      hubPanel({ ...base, status: status({ enabled: false }), suspended: false, declined: false }),
    ).toBe('service_paused');
    const asks = status({
      consent: { required: true, given_at: null, notice_id: NOTICE, notice_version: '1' },
    });
    expect(needsConsent(asks)).toBe(true);
    expect(hubPanel({ ...base, status: asks, suspended: false, declined: true })).toBe(
      'consent_declined',
    );
    expect(hubPanel({ ...base, suspended: false, declined: false })).toBeNull();
  });

  it('shows uses left only when the API sends a number', () => {
    expect(usageLevel({ enabled: true })).toBeNull();
    expect(usageLevel({ enabled: true, remaining: 0 })).toBeNull();
    expect(usageLevel({ enabled: true, remaining: 2, warn_at: 2 })).toMatchObject({
      n: 2,
      low: true,
    });
    expect(usageLevel({ enabled: true, remaining: 9, warn_at: 2 })).toMatchObject({ low: false });
  });
});

describe('runs, photos and briefs', () => {
  it('reads a run outcome', () => {
    expect(runOutcome(run({ status: 'running' }))).toBe('working');
    expect(runOutcome(run({}))).toBe('done');
    expect(runOutcome(run({ error_code: 'VALIDATION_REMOVED_CONTENT' }))).toBe(
      'validation_removed',
    );
    expect(runOutcome(run({ status: 'blocked_policy' }))).toBe('blocked');
    expect(runOutcome(run({ status: 'failed', error_code: 'TIMED_OUT' }))).toBe('timed_out');
    expect(runOutcome(run({ status: 'failed', error_code: 'NO_ADAPTER' }))).toBe('not_set_up');
    expect(runOutcome(run({ status: 'failed', error_code: 'INTERNAL' }))).toBe('failed');
  });

  it('maps photo checks and refusals', () => {
    expect(photoResultFrom({ result: 'ok', reasons: [] }, null)).toBe('good');
    expect(photoResultFrom({ result: 'warn', reasons: ['too_dark'] }, null)).toBe('too_dark');
    expect(photoResultFrom(null, { code: 'AI_PHOTO_REFUSED', details: { reason: 'person' } })).toBe(
      'person',
    );
    expect(
      photoResultFrom(null, { code: 'AI_PHOTO_UNCLEAR', details: { reason: 'still_checking' } }),
    ).toBe('still_checking');
    expect(photoResultFrom(null, { code: 'AI_DISABLED', details: { reason: 'not_set_up' } })).toBe(
      'not_set_up',
    );
    expect(browserCheck({ type: 'image/heic', size: 10 })).toBe('wrong_file');
    expect(browserCheck({ type: 'image/jpeg', size: 13_000_000 })).toBe('too_large');
    expect(browserCheck({ type: 'image/png', size: 1000 })).toBeNull();
  });

  it('builds the brief body as the phone does, with no budget', () => {
    const a = {
      ...EMPTY_ANSWERS,
      room: 'kitchen' as const,
      styleIds: ['a', 'b', 'c'],
      needs: ['More storage'],
      needOwn: ' A tea corner ',
      keep: [BRIEF.nothing],
      timeline: 'later' as const,
    };
    expect(briefBody(a, RUN_ID)).toEqual({
      room_type: 'kitchen',
      style_ids: ['a', 'b'],
      needs: 'More storage, A tea corner',
      must_keep: '',
      timeline: 'later',
      analysis_run_id: RUN_ID,
    });
    expect(briefMissing(EMPTY_ANSWERS)).toBe(BRIEF.roomWhy);
    expect(briefMissing({ ...EMPTY_ANSWERS, room: 'living' })).toBe(BRIEF.needsWhy);
    expect(briefMissing(a)).toBeNull();
    expect(sectionValue('questions_for_professional', 'one\n\n two \n')).toEqual(['one', 'two']);
  });

  it("reads the latest brief version, a reading with the person's room, and a moodboard", () => {
    expect(latestVersion(BRIEF_RUN)!.version).toBe(1);
    const sent = run({
      output: {
        sections: SECTIONS,
        flags: { injection_suspected: false },
        versions: [
          {
            version: 2,
            sections: { ...SECTIONS, summary: 'Edited' },
            edited_at: '2026-11-22T11:00:00.000Z',
            after_send: false,
            sent_at: '2026-11-22T11:00:00.000Z',
            conversation_id: null,
          },
        ],
      },
    });
    expect(latestVersion(sent)).toMatchObject({ version: 2, sections: { summary: 'Edited' } });
    const reading = readAnalysis(
      run({
        capability: 'room_analysis',
        output: {
          ...ANALYSIS,
          user_edits: { room_type: 'study', edited_at: '2026-11-22T11:00:00.000Z' },
        },
      }),
    );
    expect(reading).toMatchObject({ room: 'study', roomEdited: true });
    expect(readAnalysis(run({ output: { nonsense: true } }))).toBeNull();
    expect(readMoodboard(MOODBOARD_RUN)!.colours).toHaveLength(4);
  });

  it('polls a run until it ends', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockReturnValueOnce(json(200, run({ status: 'done' })));
    vi.stubGlobal('fetch', fetch);
    let t = 0;
    const p = pollRun(run({ status: 'running' }), {
      alive: () => true,
      onLong: () => undefined,
      now: () => (t += 1000),
    });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await p).toMatchObject({ status: 'done' });
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
});

describe('API client', () => {
  it('uploads a room photo: create, presigned POST to storage, complete', async () => {
    const calls: { url: string; method: string; body: unknown }[] = [];
    const fetcher = vi.fn((url: string, init?: RequestInit) => {
      const u = url;
      calls.push({ url: u, method: init?.method ?? 'GET', body: init?.body });
      if (u === '/api/v1/files')
        return json(201, {
          file_id: FILE_ID,
          upload: {
            url: 'https://bucket.test-fixture.example/upload',
            fields: { key: 'incoming/x' },
            expires_at: '2026-11-22T11:00:00.000Z',
          },
        });
      if (u.startsWith('https://bucket')) return empty(204);
      return json(202, {
        file_id: FILE_ID,
        purpose: 'ai_input',
        scan_status: 'pending',
        moderation_status: 'not_applicable',
        exif_stripped: false,
        ready: false,
        width: null,
        height: null,
      });
    });
    const file = fileOf(new Uint8Array([1, 2, 3]), 'room.jpg', 'image/jpeg');
    const r = await uploadRoomPhoto(file, fetcher as typeof fetch);
    expect(r).toEqual({ ok: true, fileId: FILE_ID });
    expect(calls.map((c) => [c.method, c.url])).toEqual([
      ['POST', '/api/v1/files'],
      ['POST', 'https://bucket.test-fixture.example/upload'],
      ['POST', `/api/v1/files/${FILE_ID}/complete`],
    ]);
    const created = JSON.parse(String(calls[0]!.body)) as Record<string, unknown>;
    expect(created).toMatchObject({ purpose: 'ai_input', mime: 'image/jpeg', size_bytes: 3 });
    expect(created.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(calls[1]!.body).toBeInstanceOf(FormData);
  });

  it('reports a failed storage upload with the file id, so it can be removed', async () => {
    const fetcher = vi.fn((url: string) =>
      url === '/api/v1/files'
        ? json(201, {
            file_id: FILE_ID,
            upload: {
              url: 'https://bucket.test-fixture.example/u',
              fields: {},
              expires_at: '2026-11-22T11:00:00.000Z',
            },
          })
        : empty(403),
    );
    const file = fileOf(new Uint8Array([1]), 'a.png', 'image/png');
    expect(await uploadRoomPhoto(file, fetcher as typeof fetch)).toMatchObject({
      ok: false,
      code: 'UPLOAD_FAILED',
      fileId: FILE_ID,
    });
  });

  it('gives Tatva AI consent on the named notice, with an idempotency key', async () => {
    const fetcher = vi.fn((_u: string, init?: RequestInit) => {
      expect(JSON.parse(init?.body as string)).toEqual({
        action: 'given',
        consents: [{ notice_id: NOTICE, purposes: ['ai_processing'] }],
      });
      expect((init?.headers as Record<string, string>)['Idempotency-Key']).toMatch(/-/);
      return json(201, { me: ME });
    });
    await giveAiConsent(NOTICE, fetcher as typeof fetch);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(aiError({ ok: false, status: 429, code: 'AI_LIMIT_REACHED', details: {} })).toMatch(
      /used this month/,
    );
    expect(aiError({ ok: false, status: 500, code: 'SOMETHING_NEW', details: {} })).toMatch(
      /Something went wrong/,
    );
  });
});

describe('paths, indexing and the CSP', () => {
  it('never indexes Tatva AI pages and allows uploads only to the storage host', () => {
    expect(isNeverIndexed('/studio/ai')).toBe(true);
    expect(isNeverIndexed('/studio/ai/brief/new')).toBe(true);
    expect(routeId(RUN_ID)).toBe(RUN_ID);
    expect(routeId('../x')).toBeNull();
    expect(newBriefFromReading(RUN_ID)).toBe(`/studio/ai/brief/new?from=${RUN_ID}`);
    expect(
      buildCsp('n', { dev: false, https: true, imageOrigins: ['https://*.storageapi.dev'] }),
    ).toContain("connect-src 'self' https://*.storageapi.dev;");
    expect(buildCsp('n', { dev: false, https: true })).toContain("connect-src 'self';");
  });
});

describe('pages', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  const flush = async () => {
    for (let i = 0; i < 6; i += 1) await act(() => Promise.resolve());
  };

  it('hub: lists helpers with states, the honesty line and the privacy line', () => {
    act(() => root.render(<HubBody ctx={ctxOf()} />));
    const rows = [...host.querySelectorAll('li[data-helper]')].map((li) => [
      li.getAttribute('data-helper'),
      li.getAttribute('data-state'),
    ]);
    expect(rows).toContainEqual(['room', 'ready']);
    expect(rows).toContainEqual(['redesign', 'not_set_up']);
    expect(host.textContent).toContain(HELPER.notSetUpLine);
    expect(host.querySelector(`a[href="/studio/ai/room"]`)).not.toBeNull();
    expect(host.querySelector('li[data-helper="redesign"] a')).toBeNull();
  });

  it('hub: a professional sees why the homeowner helpers are not theirs', () => {
    act(() => root.render(<HubBody ctx={ctxOf({ role: 'professional' })} />));
    expect(host.textContent).toContain(FRAME.professionalTitle);
    expect(host.querySelector('li[data-helper="brief"]')!.getAttribute('data-state')).toBe(
      'homeowners_only',
    );
  });

  it('frame: signed out asks to sign in and comes back here', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((u: string) =>
        u.endsWith('/auth/web/status')
          ? json(200, { enabled: true })
          : fail(401, 'UNAUTHENTICATED'),
      ),
    );
    act(() =>
      root.render(
        <AiFrame title="T" here={AI_HUB_PATH}>
          {() => <p>inside</p>}
        </AiFrame>,
      ),
    );
    await flush();
    expect(host.textContent).toContain(FRAME.signInTitle);
    expect(host.querySelector('a[href="/sign-in?next=%2Fstudio%2Fai"]')).not.toBeNull();
    expect(host.textContent).not.toContain('inside');
  });

  it('frame: Tatva AI area switched off says it is not available', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((u: string) => {
        const url = u;
        if (url.endsWith('/auth/web/status')) return json(200, { enabled: true });
        if (url.endsWith('/me')) return json(200, ME);
        if (url.endsWith('/app/features')) return json(200, features({ ai: 'off' }));
        return json(200, status());
      }),
    );
    act(() =>
      root.render(
        <AiFrame title="T" here={AI_HUB_PATH}>
          {() => <p>inside</p>}
        </AiFrame>,
      ),
    );
    await flush();
    expect(host.textContent).toContain('NOT_AVAILABLE');
    expect(host.textContent).not.toContain('inside');
  });

  it('brief: a done brief shows its sections marked Made with Tatva AI and the moodboard step', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => json(200, BRIEF_RUN)),
    );
    act(() => root.render(<BriefView ctx={ctxOf()} id={RUN_ID} />));
    await flush();
    expect(host.textContent).toContain(AI_TAG);
    expect(host.textContent).toContain(SECTIONS.summary);
    expect(host.textContent).toContain(SECTIONS.questions_for_professional[0]);
    expect(host.textContent).toContain(BRIEF.makeMoodboard);
    expect(host.textContent).toContain(BRIEF.sendInApp);
  });

  it('brief: a blocked run asks to change the answers; never a made-up brief', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => json(200, run({ status: 'blocked_policy', output: null }))),
    );
    act(() => root.render(<BriefView ctx={ctxOf()} id={RUN_ID} />));
    await flush();
    expect(host.textContent).toContain(BRIEF.blocked);
    expect(host.textContent).not.toContain(AI_TAG);
  });

  it('moodboard: colours, materials and furniture direction, words only, with save', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => json(200, MOODBOARD_RUN)),
    );
    act(() => root.render(<MoodboardView ctx={ctxOf()} id={RUN_ID} />));
    await flush();
    expect(host.textContent).toContain(MOODBOARD.tag);
    expect(host.textContent).toContain('TEST Ink');
    expect(host.textContent).toContain('Low seating');
    expect(host.textContent).toContain(MOODBOARD.noImages);
    expect(host.textContent).toContain(MOODBOARD.save);
    expect(host.querySelectorAll('svg rect').length).toBe(4);
  });

  it('reading: what the photo shows, no sizes line, and the next steps', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((u: string) =>
        u.includes('/rooms/readings/')
          ? fail(404, 'NOT_FOUND')
          : json(200, run({ capability: 'room_analysis', output: ANALYSIS })),
      ),
    );
    act(() => root.render(<RoomReading ctx={ctxOf()} id={RUN_ID} />));
    await flush();
    expect(host.textContent).toContain(AI_TAG);
    expect(host.textContent).toContain(READING.noSize);
    expect(host.textContent).toContain('Living room');
    expect(host.textContent).toContain('Coffee table');
    expect(host.querySelector(`a[href="${newBriefFromReading(RUN_ID)}"]`)).not.toBeNull();
    expect(host.textContent).toContain(READING.makeMoodboard);
  });

  it('brief form: says what is missing before anything is sent', async () => {
    const fetch = vi.fn(() => json(200, { data: [] }));
    vi.stubGlobal('fetch', fetch);
    act(() => root.render(<BriefForm ctx={ctxOf()} from={null} />));
    await flush();
    expect(host.textContent).toContain(BRIEF.stylesNone);
    const form = host.querySelector('form')!;
    act(() => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(host.textContent).toContain(BRIEF.roomWhy);
    // Only the styles list was read; no brief was asked for.
    expect(fetch.mock.calls.map((c) => String((c as unknown[])[0]))).toEqual([
      '/api/v1/taxonomy/styles',
    ]);
  });

  it('room photos: reading not set up and no rooms says so, with no upload control', () => {
    const ctx = ctxOf({ features: features({ ai: 'on', photo_analysis: 'not_set_up' }) });
    act(() => root.render(<RoomReader ctx={ctx} />));
    expect(host.textContent).toContain('Not set up yet');
    expect(host.querySelector('input[type="file"]')).toBeNull();
  });

  it('room photos: ready shows the photo tips and the chooser', () => {
    act(() => root.render(<RoomReader ctx={ctxOf()} />));
    expect(host.querySelector('input[type="file"]')!.getAttribute('accept')).toBe(
      'image/jpeg,image/png,image/webp',
    );
    expect(host.textContent).toContain('Photograph one room');
  });

  it('MVP-T46: a failed brief run says provider down or timed out, not the general words', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        json(200, run({ status: 'failed', output: null, error_code: 'PROVIDER_UNAVAILABLE' })),
      ),
    );
    act(() => root.render(<BriefView ctx={ctxOf()} id={RUN_ID} />));
    await flush();
    expect(host.textContent).toContain("Tatva AI can't be reached right now");
    expect(host.textContent).not.toContain("That didn't work");
    vi.stubGlobal(
      'fetch',
      vi.fn(() => json(200, run({ status: 'failed', output: null, error_code: 'TIMED_OUT' }))),
    );
    act(() => root.render(<BriefView ctx={ctxOf()} id={`${RUN_ID}x`} />));
    await flush();
    expect(host.textContent).toContain('No response from Tatva AI');
  });

  it('MVP-T46: an error answer shows the state panel for a Tatva AI failure, else one line', () => {
    act(() =>
      root.render(<ErrorView error={{ state: 'limit_reached', resetDate: 'Fri 1 Jan 2027' }} />),
    );
    expect(host.textContent).toContain("You've used this month's Tatva AI designs");
    expect(host.textContent).toContain('You can make more after Fri 1 Jan 2027.');
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    act(() => root.render(<ErrorView error={{ state: 'service_paused' }} />));
    expect(host.textContent).toContain('Tatva AI is paused for now');
    expect(host.textContent).toContain('Your work is safe. Try again later.');
    act(() => root.render(<ErrorView error="Something went wrong. Try again in a moment." />));
    expect(host.textContent).toBe('Something went wrong. Try again in a moment.');
    act(() => root.render(<ErrorView error={null} />));
    expect(host.textContent).toBe('');
  });

  it('usage line draws nothing without a number', () => {
    act(() => root.render(<UsageLine status={{ enabled: true }} />));
    expect(host.textContent).toBe('');
    act(() => root.render(<UsageLine status={{ enabled: true, remaining: 1, warn_at: 2 }} />));
    expect(host.textContent).toContain('1 left this month');
  });
});

describe('MVP-T46: Tatva AI failure messages (shared with the phone)', () => {
  it('maps error answers to the four failure states, paused and not set up', () => {
    expect(
      aiErrorView(
        { status: 429, code: 'AI_LIMIT_REACHED', details: { reset_at: '2027-01-01T06:00:00Z' } },
        'x',
      ),
    ).toMatchObject({ state: 'limit_reached', resetDate: formatDay('2027-01-01T06:00:00Z') });
    expect(aiErrorView({ code: 'AI_LIMIT_REACHED', details: {} }, 'x')).toEqual({
      state: 'limit_reached',
    });
    expect(aiErrorView({ code: 'AI_DISABLED', details: { reason: 'paused' } }, 'x')).toEqual({
      state: 'service_paused',
    });
    expect(aiErrorView({ code: 'AI_POLICY_BLOCKED', details: {} }, 'x')).toEqual({
      state: 'content_policy',
    });
    expect(
      aiErrorView({ code: 'AI_DISABLED', details: { reason: 'provider_unavailable' } }, 'x'),
    ).toEqual({ state: 'provider_down' });
    expect(aiErrorView({ code: 'AI_DISABLED', details: { reason: 'no_adapter' } }, 'x')).toEqual({
      state: 'not_set_up',
    });
  });

  it('negative: anything else keeps the screen words', () => {
    expect(aiErrorView({ status: 0, code: 'NETWORK', details: {} }, 'offline words')).toBe(
      'offline words',
    );
    expect(aiErrorView({ status: 422, code: 'VALIDATION_FAILED', details: {} }, 'fix')).toBe('fix');
  });

  it('a run the provider failed is provider down; a rate limit too', () => {
    const r = (error_code: string) => ({ status: 'failed', error_code }) as unknown as AiRun;
    expect(runOutcome(r('PROVIDER_UNAVAILABLE'))).toBe('provider_down');
    expect(runOutcome(r('PROVIDER_RATE_LIMITED'))).toBe('provider_down');
    expect(runOutcome(r('INTERNAL'))).toBe('failed');
  });

  it('says the same words as the phone', () => {
    expect(stateCopy('provider_down')).toEqual({
      title: "Tatva AI can't be reached right now",
      body: 'Your choices are kept. Try again in a few minutes.',
      tone: 'danger',
    });
    expect(stateCopy('service_paused').body).toBe('Your work is safe. Try again later.');
  });
});
