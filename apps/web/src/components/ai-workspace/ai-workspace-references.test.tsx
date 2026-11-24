// @vitest-environment jsdom
import {
  colourName,
  type ReferenceAnalysis,
  type WorkspaceProject,
  type WorkspaceReference,
} from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemberResult } from '@/lib/member-api';
import { seriousViolations } from '@/components/plan-studio/a11y/axe-check';
import { GenerateBar } from './GenerateBar';
import {
  REFS_NOTE_KEY,
  ReferenceSlots,
  addErrorLine,
  type ReferenceControl,
} from './ReferenceSlots';
import {
  uploadReferencePicture,
  type ReferenceUpload,
  type ReferenceUploadOptions,
} from './reference-upload';
import { SettingsPanel } from './SettingsPanel';
import { WS } from './workspace-copy';
import type { GenState } from './workspace-model';

/**
 * ARD 08 (prompt 08 E.19 to E.21, G): "Inspiration (optional)". Every reference, reading and file
 * id here is a TEST FIXTURE shaped like the API's answer; nothing is uploaded or read.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const analysis = (over: Partial<ReferenceAnalysis> = {}): ReferenceAnalysis => ({
  palette: ['#f2ead8', '#8a5a3b', '#2f4a3a', '#c9a227'],
  materials: ['light-oak', 'cane', 'linen'],
  furniture: ['low-sofa'],
  lighting: ['warm'],
  style_words: ['calm', 'earthy-modern'],
  style_match: null,
  composition: { view: 'wide', height: 'eye_level' },
  mood: ['calm'],
  contains_people: false,
  contains_text: false,
  contains_logo_or_brand: false,
  refusal: null,
  notes: [],
  flags: { injection_suspected: false },
  ...over,
});

const ref = (n: number, over: Partial<WorkspaceReference> = {}): WorkspaceReference => ({
  id: ID(50 + n),
  file_id: ID(60 + n),
  role: 'style',
  status: 'ready',
  analysis: analysis(),
  created_at: '2026-11-24T10:00:00.000Z',
  ...over,
});

const okProject = { ok: true, status: 200, data: {} as WorkspaceProject } as const;

function makeControl(over: Partial<ReferenceControl> = {}) {
  const add = vi.fn((_body: unknown): Promise<MemberResult<WorkspaceProject>> =>
    Promise.resolve({ ...okProject }),
  );
  const patch = vi.fn((_id: string, _body: unknown): Promise<MemberResult<WorkspaceProject>> =>
    Promise.resolve({ ...okProject }),
  );
  const remove = vi.fn((_id: string): Promise<MemberResult<unknown>> =>
    Promise.resolve({ ok: true, status: 204, data: undefined }),
  );
  const control: ReferenceControl = {
    items: [],
    state: 'on',
    max: 3,
    add,
    patch,
    remove,
    upload: vi.fn((): Promise<ReferenceUpload> => Promise.resolve({ ok: true, fileId: ID(70) })),
    ...over,
  };
  return { control, add, patch, remove };
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  window.localStorage.setItem(REFS_NOTE_KEY, '1');
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

const flush = async (n = 10) => {
  for (let i = 0; i < n; i += 1) await act(() => Promise.resolve());
};
const text = () => host.textContent ?? '';
const click = (el: Element | null | undefined) =>
  act(() => {
    if (!el) throw new Error('element not found');
    (el as HTMLElement).click();
  });
const button = (label: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label,
  );
const addButton = () => host.querySelector<HTMLButtonElement>('[data-action="add-reference"]')!;
const fileInput = () =>
  host.querySelector<HTMLInputElement>('input[data-input="workspace-reference"]')!;
const pick = async (file = new File(['x'], 'room.jpg', { type: 'image/jpeg' })) => {
  const input = fileInput();
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  act(() => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush(2);
};

async function slots(control: ReferenceControl, online = true) {
  act(() => {
    root.render(<ReferenceSlots control={control} disabled={!online} online={online} />);
  });
  await flush();
}

describe('ReferenceSlots: empty and add', () => {
  it('empty: the add button is a keyboard-reachable button and opens a JPEG/PNG/WebP input', async () => {
    const { control } = makeControl();
    await slots(control);
    const add = addButton();
    expect(add.tagName).toBe('BUTTON');
    expect(add.textContent).toContain(WS['ws.refs.add']);
    expect(add.getAttribute('aria-disabled')).toBeNull();
    expect(fileInput().accept).toBe('image/jpeg,image/png,image/webp');
    const open = vi.spyOn(fileInput(), 'click');
    click(add);
    expect(open).toHaveBeenCalledTimes(1);
    expect(await seriousViolations(host)).toEqual([]);
  });

  it('uploading: the real percentage and Cancel, then the picture is attached as Style', async () => {
    let progress: ((p: number) => void) | undefined;
    let finish: ((r: ReferenceUpload) => void) | undefined;
    let signal: AbortSignal | undefined;
    const upload = vi.fn(
      (_f: File, o?: ReferenceUploadOptions) =>
        new Promise<ReferenceUpload>((resolve) => {
          progress = o?.onProgress;
          signal = o?.signal;
          finish = resolve;
        }),
    );
    const { control, add } = makeControl({ upload });
    await slots(control);
    await pick();
    expect(host.querySelector('[data-ref="uploading"]')!.textContent).toContain(
      WS['ws.photo.uploading_plain'],
    );
    act(() => progress!(42));
    expect(text()).toContain('Uploading 42%');
    expect(host.querySelector('progress')!.getAttribute('value')).toBe('42');
    act(() => finish!({ ok: true, fileId: ID(70) }));
    await flush();
    expect(add).toHaveBeenCalledWith({ file_id: ID(70), role: 'style' });
    expect(signal!.aborted).toBe(false);
    expect(host.querySelector('[data-ref="uploading"]')).toBeNull();
  });

  it('Cancel aborts the upload and removes the row', async () => {
    let signal: AbortSignal | undefined;
    const upload = vi.fn(
      (_f: File, o?: ReferenceUploadOptions) =>
        new Promise<ReferenceUpload>((resolve) => {
          signal = o?.signal;
          o?.signal?.addEventListener('abort', () =>
            resolve({ ok: false, kind: 'cancelled', code: 'CANCELLED' }),
          );
        }),
    );
    const { control, add } = makeControl({ upload });
    await slots(control);
    await pick();
    click(button(WS['ws.refs.cancel']));
    await flush();
    expect(signal!.aborted).toBe(true);
    expect(host.querySelector('[data-ref="uploading"]')).toBeNull();
    expect(add).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')!.textContent).toBe('');
  });

  it('an add refused for size, a duplicate or the limit says why in plain words', async () => {
    const issue = (rule: string) => ({
      ok: false as const,
      status: 422,
      code: 'VALIDATION_FAILED',
      details: { issues: [{ path: 'file_id', rule }] },
    });
    const removeFile = vi.fn((_url: string) =>
      Promise.resolve(new Response(null, { status: 204 })),
    );
    vi.stubGlobal('fetch', removeFile);
    const { control, add } = makeControl();
    add.mockResolvedValueOnce(issue('too_small'));
    await slots(control);
    await pick();
    await flush();
    expect(host.querySelector('[role="alert"]')!.textContent).toBe(WS['ws.refs.err_too_small']);
    // The picture that was not attached is deleted again.
    expect(removeFile.mock.calls[0]![0]).toBe(`/api/v1/files/${ID(70)}`);
    expect(addErrorLine(issue('duplicate'), 3)).toBe(WS['ws.refs.err_duplicate']);
    expect(addErrorLine(issue('reference_limit'), 3)).toBe(
      'You have added 3 references. Remove one to add another.',
    );
    expect(addErrorLine({ code: 'AI_DISABLED', details: { reason: 'not_set_up' } }, 3)).toBe(
      WS['ws.refs.not_set_up'],
    );
  });
});

describe('ReferenceSlots: one row per status', () => {
  it('pending and analysing: "Reading this picture" with the thumbnail, role and Remove', async () => {
    const { control } = makeControl({
      items: [
        ref(1, { status: 'pending', analysis: null }),
        ref(2, { status: 'analysing', analysis: null }),
      ],
    });
    await slots(control);
    const rows = [...host.querySelectorAll('[role="group"]')];
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.textContent).toContain(WS['ws.refs.reading']);
      expect(row.querySelector('select')).not.toBeNull();
      expect(row.querySelector('[data-action="remove-reference"]')).not.toBeNull();
    }
    const img = rows[0]!.querySelector('img')!;
    expect(img.getAttribute('src')).toBe(`/api/v1/files/${ID(61)}?variant=thumb`);
    expect(rows[0]!.getAttribute('aria-label')).toBe('Reference picture 1');
  });

  it('ready: palette dots named in words and up to 3 words from the reading', async () => {
    const palette = ['#f2ead8', '#8a5a3b', '#2f4a3a'];
    const { control } = makeControl({ items: [ref(1, { analysis: analysis({ palette }) })] });
    await slots(control);
    const dots = host.querySelector('[data-palette]')!;
    expect(dots.getAttribute('role')).toBe('img');
    expect(dots.getAttribute('aria-label')).toBe(
      `${WS['ws.refs.colours']}: ${palette.map(colourName).join(', ')}`,
    );
    expect(dots.children).toHaveLength(3);
    expect(host.querySelector('[data-words]')!.textContent).toBe('calm, earthy modern, light oak');
    expect(await seriousViolations(host)).toEqual([]);
  });

  it.each([
    ['person', WS['ws.refs.refused_person']],
    ['document', WS['ws.refs.refused_document']],
    ['not_an_interior', WS['ws.refs.refused_not_interior']],
  ] as const)('refused (%s): dimmed, the plain reason, only Remove', async (reason, line) => {
    const { control } = makeControl({
      items: [ref(1, { status: 'refused', analysis: analysis({ refusal: reason }) })],
    });
    await slots(control);
    const row = host.querySelector('[role="group"]')!;
    expect(row.textContent).toContain(line);
    expect(row.querySelector('img')!.getAttribute('data-dimmed')).toBe('true');
    expect(row.querySelector('select')).toBeNull();
    expect(row.querySelector('[data-palette]')).toBeNull();
    expect([...row.querySelectorAll('button')].map((b) => b.dataset.action)).toEqual([
      'remove-reference',
    ]);
  });

  it('failed: the line, Try again sends retry, Remove sends delete', async () => {
    const { control, patch, remove } = makeControl({
      items: [ref(1, { status: 'failed', analysis: null })],
    });
    await slots(control);
    expect(text()).toContain(WS['ws.refs.failed']);
    click(button(WS['ws.refs.retry']));
    await flush();
    expect(patch).toHaveBeenCalledWith(ID(51), { retry: true });
    click(host.querySelector('[data-action="remove-reference"]'));
    await flush();
    expect(remove).toHaveBeenCalledWith(ID(51));
  });

  it('the role select lists 6 roles with their meanings and changes the role only', async () => {
    const { control, patch } = makeControl({ items: [ref(1)] });
    await slots(control);
    const select = host.querySelector('select')!;
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'Style: its overall style',
      'Colour: its colours',
      'Material: its materials and textures',
      'Furniture: its furniture types and shapes',
      'Lighting: its lighting and mood',
      'Layout: its composition, only for Conceptual ideas',
    ]);
    expect(host.querySelector(`label[for="${select.id}"]`)!.textContent).toBe(WS['ws.refs.role']);
    act(() => {
      select.value = 'colour';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
    expect(patch).toHaveBeenCalledWith(ID(51), { role: 'colour' });
  });
});

describe('ReferenceSlots: when nothing can be added', () => {
  it('limit reached: add disabled with the full line', async () => {
    const { control } = makeControl({ items: [ref(1), ref(2), ref(3)] });
    await slots(control);
    expect(addButton().getAttribute('aria-disabled')).toBe('true');
    expect(text()).toContain('You have added 3 references. Remove one to add another.');
    const open = vi.spyOn(fileInput(), 'click');
    click(addButton());
    expect(open).not.toHaveBeenCalled();
  });

  it('not set up: add disabled with "Reading inspiration photos is not set up yet"', async () => {
    const { control } = makeControl({ state: 'not_set_up' });
    await slots(control);
    expect(addButton().getAttribute('aria-disabled')).toBe('true');
    expect(host.querySelector('[data-refs-why]')!.textContent).toBe(
      'Reading inspiration photos is not set up yet',
    );
  });

  it('offline: add disabled with a note', async () => {
    const { control } = makeControl({ items: [ref(1)] });
    await slots(control, false);
    expect(addButton().getAttribute('aria-disabled')).toBe('true');
    expect(host.querySelector('[data-refs-why]')!.textContent).toBe(WS['ws.refs.offline']);
    expect(host.querySelector('select')!.disabled).toBe(true);
  });
});

describe('ReferenceSlots: the one-time note', () => {
  it('shows before the first upload, once per viewer', async () => {
    window.localStorage.removeItem(REFS_NOTE_KEY);
    const { control } = makeControl();
    await slots(control);
    expect(host.querySelector('[data-note="refs"]')!.textContent).toContain(WS['ws.refs.note']);
    click(button(WS['ws.refs.note_ok']));
    expect(host.querySelector('[data-note="refs"]')).toBeNull();
    expect(window.localStorage.getItem(REFS_NOTE_KEY)).toBe('1');
    act(() => root.unmount());
    root = createRoot(host);
    await slots(control);
    expect(host.querySelector('[data-note="refs"]')).toBeNull();
  });

  it('the first upload also counts as seen', async () => {
    window.localStorage.removeItem(REFS_NOTE_KEY);
    const { control } = makeControl();
    await slots(control);
    await pick();
    await flush();
    expect(host.querySelector('[data-note="refs"]')).toBeNull();
    expect(window.localStorage.getItem(REFS_NOTE_KEY)).toBe('1');
  });

  it('blocked storage: the note still shows and nothing throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { control } = makeControl();
    await slots(control);
    expect(host.querySelector('[data-note="refs"]')).not.toBeNull();
    click(button(WS['ws.refs.note_ok']));
    expect(host.querySelector('[data-note="refs"]')).toBeNull();
    vi.restoreAllMocks();
  });
});

describe('SettingsPanel and GenerateBar', () => {
  const panel = (references: ReferenceControl | null) =>
    act(() =>
      root.render(
        <SettingsPanel
          draft={{}}
          onChange={() => undefined}
          roomTypes={[]}
          styleLoad={{ state: 'ready', items: [], auto: null }}
          cap={1}
          promptMax={1000}
          seedShown={false}
          disabled={false}
          photo={null}
          references={references}
        />,
      ),
    );

  it('the section is after Fine-tune and only when the page passes it', async () => {
    panel(null);
    expect(text()).not.toContain(WS['ws.refs.title']);
    panel(makeControl().control);
    await flush();
    const titles = [...host.querySelectorAll('h3')].map((h) => h.textContent);
    expect(titles.at(-1)).toBe('Inspiration (optional)');
    expect(titles.at(-2)).toContain(WS['ws.fine.title']);
  });

  const gen: GenState = {
    action: 'generate',
    label: 'Generate',
    disabled: false,
    line: null,
  };

  it.each([
    [0, null],
    [1, '1 reference was used as words only'],
    [2, '2 references were used as words only'],
  ])('words only %i: %s', (n, line) => {
    act(() => root.render(<GenerateBar state={gen} onPress={() => undefined} wordsOnly={n} />));
    const note = host.querySelector('[data-note="words-only"]');
    if (line === null) expect(note).toBeNull();
    else expect(note!.textContent).toBe(line);
  });
});

describe('uploadReferencePicture', () => {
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
  const FILE = '00000000-0000-4000-8000-000000000070';
  const created = {
    file_id: FILE,
    upload: {
      url: 'https://storage.test/up',
      fields: { key: 'k' },
      expires_at: '2026-11-24T11:00:00.000Z',
    },
  };
  const status = (over: Record<string, unknown>) => ({
    file_id: FILE,
    purpose: 'ai_reference',
    scan_status: 'pending',
    moderation_status: 'not_applicable',
    exif_stripped: false,
    ready: false,
    width: 1200,
    height: 900,
    ...over,
  });
  const res = (code: number, body?: unknown) =>
    Promise.resolve(
      new Response(body === undefined ? null : JSON.stringify(body), {
        status: code,
        headers: { 'content-type': 'application/json' },
      }),
    );
  const file = () => new File(['x'], 'room.jpg', { type: 'image/jpeg' });

  it('posts purpose ai_reference, completes, then waits until the file is ready', async () => {
    let reads = 0;
    const f = vi.fn((url: string, _init?: RequestInit) => {
      if (url === '/api/v1/files') return res(201, created);
      if (url === 'https://storage.test/up') return res(204);
      if (url.endsWith('/complete')) return res(200, status({}));
      if (url.endsWith('/status')) {
        reads += 1;
        return res(200, status(reads < 2 ? {} : { scan_status: 'clean', ready: true }));
      }
      return res(404, { error: { code: 'NOT_FOUND', message: 'x', details: {}, request_id: 'r' } });
    });
    const r = await uploadReferencePicture(file(), {
      fetcher: f as unknown as typeof fetch,
      pollMs: 1,
    });
    expect(r).toEqual({ ok: true, fileId: FILE });
    const body = JSON.parse((f.mock.calls[0]![1] as unknown as RequestInit).body as string) as {
      purpose: string;
    };
    expect(body.purpose).toBe('ai_reference');
    expect(reads).toBe(2);
  });

  it('flag off: 403 FILE_PURPOSE_NOT_ALLOWED is "not allowed"', async () => {
    const f = vi.fn(() =>
      res(403, {
        error: { code: 'FILE_PURPOSE_NOT_ALLOWED', message: 'x', details: {}, request_id: 'r' },
      }),
    );
    const r = await uploadReferencePicture(file(), { fetcher: f as unknown as typeof fetch });
    expect(r).toMatchObject({ ok: false, kind: 'not_allowed' });
  });

  it('a blocked scan is refused and the file is deleted', async () => {
    const f = vi.fn((url: string, init?: RequestInit) => {
      if (url === '/api/v1/files') return res(201, created);
      if (url === 'https://storage.test/up') return res(204);
      if (url.endsWith('/complete')) return res(200, status({}));
      if (url.endsWith('/status')) return res(200, status({ scan_status: 'blocked' }));
      if (init?.method === 'DELETE') return res(204);
      return res(404, {});
    });
    const r = await uploadReferencePicture(file(), {
      fetcher: f as unknown as typeof fetch,
      pollMs: 1,
    });
    expect(r).toMatchObject({ ok: false, kind: 'blocked' });
    await flush();
    expect(
      f.mock.calls.some((c) => c[1]?.method === 'DELETE' && c[0] === `/api/v1/files/${FILE}`),
    ).toBe(true);
  });

  it('a GIF never leaves the browser', async () => {
    const f = vi.fn();
    const r = await uploadReferencePicture(new File(['x'], 'a.gif', { type: 'image/gif' }), {
      fetcher: f as unknown as typeof fetch,
    });
    expect(r).toMatchObject({ ok: false, kind: 'wrong_file' });
    expect(f).not.toHaveBeenCalled();
  });
});
