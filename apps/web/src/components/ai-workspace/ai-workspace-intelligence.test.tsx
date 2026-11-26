// @vitest-environment jsdom
import {
  AUTO_STYLE_CARD,
  STYLE_SPECS,
  WorkspaceRoomType,
  colourName,
  swatchLabel,
  type AiStatus,
  type AppFeatures,
  type Me,
  type WorkspacePreferences,
  type WorkspaceProject,
  type WorkspaceRun,
  type WorkspaceStyleList,
} from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiContext } from '@/components/ai-helpers/AiFrame';
import { seriousViolations } from '@/components/plan-studio/a11y/axe-check';
import { ToastProvider } from '@/components/ui/Toast';
import { WhyThisDesign } from './ContextPanel';
import { RoomTypePicker } from './RoomTypePicker';
import { StylePicker, type StyleLoad } from './StylePicker';
import { WS } from './workspace-copy';
import { ProjectWorkspace } from './WorkspacePages';

/**
 * ARD 07 (prompt 07 E.14 to E.18, G, J.8): style cards with swatches, the room type order, grounded
 * "why" lines with colour dots, what Tatva remembers, and the optional Vastu panel. Every style id,
 * project, line and Vastu text here is a TEST FIXTURE shaped like the API's answer.
 */

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, replace: nav.replace, back: vi.fn() }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PROJECT = ID(1);
const PHOTO = ID(2);

const LIST: WorkspaceStyleList = {
  items: STYLE_SPECS.map((spec, i) => ({
    id: ID(100 + i),
    slug: spec.slug,
    display_name: spec.display_name,
    summary: spec.summary,
    swatch: [...spec.swatch],
    swatch_label: swatchLabel(spec.swatch),
    materials: spec.materials.slice(0, 3),
    best_room_types: [...spec.best_room_types],
  })),
  auto: { ...AUTO_STYLE_CARD },
};
const ready: StyleLoad = { state: 'ready', items: LIST.items, auto: LIST.auto };

const ON: AppFeatures = {
  flags: Object.fromEntries(
    ['ai', 'room_upload', 'ai_redesign', 'ai_workspace', 'redesign_variations'].map((k) => [
      k,
      { state: 'on' as const, missing: [] },
    ]),
  ),
};
const status: AiStatus = {
  enabled: true,
  paused: false,
  consent: {
    required: false,
    given_at: '2026-11-20T10:00:00.000Z',
    notice_id: ID(9),
    notice_version: '1',
  },
  active_run_id: null,
  capabilities: { room_redesign: { enabled: true } },
  data_processing_regions: ['global'],
};
const ctx: AiContext = {
  me: { id: 'me', active_role: 'homeowner', status: 'active', suspension: null } as unknown as Me,
  role: 'homeowner',
  suspended: false,
  features: ON,
  status,
  statusFailed: false,
  reloadStatus: () => undefined,
  declined: false,
  withConsent: (a) => a(),
  openConsent: () => undefined,
};

const PREFS: WorkspacePreferences = {
  liked_styles: ['japandi'],
  disliked_styles: ['art-deco'],
  liked_materials: ['light-oak'],
  avoid_materials: [],
  colour_mood: 'earthy',
  updated_at: '2026-11-24T10:00:00.000Z',
};
const VASTU_FOOTER = 'TEST FIXTURE footer: directions are not checked from a photo.';

const project = (over: Partial<WorkspaceProject> = {}): WorkspaceProject => ({
  id: PROJECT,
  title: 'TEST FIXTURE pooja corner',
  room_type: 'pooja',
  thumbnail_file_id: PHOTO,
  current_version_id: null,
  updated_at: '2026-11-24T10:00:00.000Z',
  last_opened_at: null,
  active_run: false,
  settings: { room_type: 'pooja' },
  source_photo_set_id: ID(10),
  source_file_id: PHOTO,
  versions: [],
  runs: [],
  references: [],
  references_state: 'off',
  turns: [],
  uses: { remaining: 4, limit: 5, reset_at: '2026-11-30T00:00:00.000Z', period_days: 7 },
  limits: { max_concepts: 4, prompt_max_chars: 1000, max_references: 3, edit_feather_px: 8 },
  edits_state: 'off',
  edits: [],
  edit_uses: {},
  segments: { state: 'off', run_id: null, version_id: null, items: [] },
  seed_supported: false,
  prompt_assist: false,
  reading: null,
  vastu: null,
  ...over,
});

const json = (code: number, body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status: code,
      headers: { 'content-type': 'application/json' },
    }),
  );

const queued: WorkspaceRun = {
  run_id: ID(20),
  status: 'queued',
  stage: 'queued',
  concept: null,
  of: 3,
  error_code: null,
  use_returned: false,
  concepts: [],
  spec_id: null,
  seed: null,
  seed_applied: null,
  brief_source: null,
  description_dropped: false,
  references_as_words: 0,
  created_at: '2026-11-24T10:00:00.000Z',
};

/**
 * A small stateful API: the PATCH keeps stored preferences when the body leaves them out (as the
 * server does) and answers with the Vastu panel only when `settings.vastu` is on.
 */
function stubApi(start: WorkspaceProject, vastuLines: string[] = []) {
  let p = start;
  const f = vi.fn((url: string, init?: RequestInit) => {
    if (url === '/api/v1/workspace/styles') return json(200, LIST);
    if (url === '/api/v1/workspace/room-types')
      return json(404, {
        error: { code: 'NOT_FOUND', message: 'x', details: {}, request_id: 'r' },
      });
    if (url.endsWith('/generations')) return json(202, queued);
    if (url === `/api/v1/workspace/projects/${PROJECT}` && init?.method === 'PATCH') {
      const body = JSON.parse(init.body as string) as { settings: WorkspaceProject['settings'] };
      const preferences = body.settings.preferences ?? p.settings.preferences;
      const settings = preferences ? { ...body.settings, preferences } : body.settings;
      p = {
        ...p,
        settings,
        vastu: settings.vastu === 'on' ? { lines: vastuLines, footer: VASTU_FOOTER } : null,
      };
      return json(200, p);
    }
    if (url === `/api/v1/workspace/projects/${PROJECT}`) return json(200, p);
    return json(404, { error: { code: 'NOT_FOUND', message: 'x', details: {}, request_id: 'r' } });
  });
  vi.stubGlobal('fetch', f);
  return f;
}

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
const flush = async (n = 12) => {
  for (let i = 0; i < n; i += 1) await act(() => Promise.resolve());
};
const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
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
const cards = () => [
  ...host.querySelectorAll<HTMLButtonElement>('[data-style-picker] [role="radio"]'),
];
const nameOf = (b: Element) =>
  document.getElementById(b.getAttribute('aria-labelledby') ?? '')?.textContent ?? '';
const patches = (f: ReturnType<typeof vi.fn>) =>
  f.mock.calls
    .filter((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')
    .map(
      (c) =>
        JSON.parse((c[1] as RequestInit).body as string) as { settings: Record<string, unknown> },
    );

function picker(props: Partial<Parameters<typeof StylePicker>[0]> = {}) {
  const onChange = vi.fn();
  const onRetry = vi.fn();
  act(() =>
    root.render(
      <StylePicker
        load={ready}
        value={null}
        onChange={onChange}
        onRetry={onRetry}
        readingDone={false}
        disabled={false}
        {...props}
      />,
    ),
  );
  return { onChange, onRetry };
}

describe('StylePicker', () => {
  it('loading: six skeleton cards, Auto still there, the group is busy', () => {
    picker({ load: { state: 'loading', items: [], auto: null } });
    expect(host.querySelectorAll('[data-skeleton]')).toHaveLength(6);
    expect(cards().map(nameOf)).toEqual([WS['ws.settings.auto']]);
    expect(host.querySelector('[role="radiogroup"]')!.getAttribute('aria-busy')).toBe('true');
    expect(text()).toContain(WS['ws.style.loading']);
  });

  it('failed: "Styles did not load" and Retry reads them again', () => {
    const { onRetry } = picker({ load: { state: 'failed', items: [], auto: null } });
    expect(text()).toContain(WS['ws.style.failed']);
    click(button(WS['ws.style.retry']));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('Auto first with its description, then the styles in the API order', () => {
    picker();
    const names = cards().map(nameOf);
    expect(names[0]).toBe(AUTO_STYLE_CARD.label);
    expect(cards()[0]!.textContent).toContain(AUTO_STYLE_CARD.description);
    expect(names.slice(1)).toEqual(LIST.items.slice(0, 6).map((s) => s.display_name));
    click(button(WS['ws.style.show_all']));
    expect(cards()).toHaveLength(16);
  });

  it('each card: 3 to 5 swatch dots named by swatch_label, and two material words', () => {
    picker();
    click(button(WS['ws.style.show_all']));
    for (const [i, item] of LIST.items.entries()) {
      const card = cards()[i + 1]!;
      const swatch = card.querySelector('[data-swatch]')!;
      expect(swatch.getAttribute('role')).toBe('img');
      expect(swatch.getAttribute('aria-label')).toBe(item.swatch_label);
      const dots = swatch.children.length;
      expect(dots).toBeGreaterThanOrEqual(3);
      expect(dots).toBeLessThanOrEqual(5);
      expect(card.getAttribute('aria-describedby')).toContain(swatch.id);
      const words = item.materials
        .slice(0, 2)
        .map((m) => m.replace(/-/g, ' '))
        .join(', ');
      expect(card.textContent).toContain(words);
    }
    const japandi = cards().find((c) => nameOf(c) === 'Japandi')!;
    expect(japandi.querySelector('[data-swatch]')!.getAttribute('aria-label')).toBe(
      swatchLabel(STYLE_SPECS.find((s) => s.slug === 'japandi')!.swatch),
    );
  });

  it('choosing a card sends its id; the chosen card is checked and Auto is null', () => {
    const { onChange } = picker();
    const japandi = cards().find((c) => nameOf(c) === 'Japandi')!;
    click(japandi);
    expect(onChange).toHaveBeenCalledWith(LIST.items.find((s) => s.slug === 'japandi')!.id);
    picker({ value: LIST.items[1]!.id });
    expect(cards()[2]!.getAttribute('aria-checked')).toBe('true');
    expect(cards()[0]!.getAttribute('aria-checked')).toBe('false');
    const { onChange: second } = picker({ value: LIST.items[1]!.id });
    click(cards()[0]);
    expect(second).toHaveBeenCalledWith(null);
  });

  it('a chosen style past the first six is never hidden', () => {
    picker({ value: LIST.items[12]!.id });
    expect(cards()).toHaveLength(16);
    expect(cards()[13]!.getAttribute('aria-checked')).toBe('true');
  });

  it('Auto line: room type only before the reading, what we saw after it', () => {
    picker({ readingDone: false });
    expect(text()).toContain(WS['ws.style.auto_no_reading']);
    picker({ readingDone: true });
    expect(text()).toContain(WS['ws.style.auto_reading']);
    picker({ value: LIST.items[0]!.id });
    expect(text()).not.toContain(WS['ws.style.auto_reading']);
  });

  it('no serious axe findings', async () => {
    picker({ value: LIST.items[0]!.id });
    expect(await seriousViolations(host)).toEqual([]);
  });
});

describe('RoomTypePicker', () => {
  it('the fixed order, Auto first, Indian rooms early; pooja, balcony and utility are there', () => {
    const onChange = vi.fn();
    act(() =>
      root.render(
        <RoomTypePicker items={null} value="auto" onChange={onChange} disabled={false} />,
      ),
    );
    const radios = [...host.querySelectorAll('[role="radio"]')].map((r) => r.textContent);
    expect(radios).toEqual(
      WorkspaceRoomType.options.map((v) =>
        v === 'auto' ? WS['ws.settings.auto'] : WS[`ws.room.${v}` as keyof typeof WS],
      ),
    );
    expect(radios.indexOf('Pooja room or corner')).toBeLessThan(radios.indexOf('Bathroom'));
    click([...host.querySelectorAll('[role="radio"]')].find((r) => r.textContent === 'Utility'));
    expect(onChange).toHaveBeenCalledWith('utility');
  });

  it('the server order wins when it sends one', () => {
    act(() =>
      root.render(
        <RoomTypePicker
          items={[
            { value: 'balcony', label: 'Balcony', order: 2 },
            { value: 'auto', label: 'Auto', order: 0 },
            { value: 'pooja', label: 'Pooja room or corner', order: 1 },
          ]}
          value="auto"
          onChange={() => undefined}
          disabled={false}
        />,
      ),
    );
    expect([...host.querySelectorAll('[role="radio"]')].map((r) => r.textContent)).toEqual([
      'Auto',
      'Pooja room or corner',
      'Balcony',
    ]);
  });
});

describe('Why this design: grounded lines', () => {
  it('a cite to direction.palette[i] shows that colour as a dot named in words', () => {
    const palette = ['#f3eee5', '#a9825f', '#3b5e58'];
    act(() =>
      root.render(
        <WhyThisDesign
          why={{
            lines: [
              { text: 'TEST FIXTURE: teak brown warms the wall', cites: ['direction.palette[1]'] },
              { text: 'TEST FIXTURE: storage stays low', cites: ['room.storage'] },
              { text: 'TEST FIXTURE: a cite past the palette', cites: ['direction.palette[5]'] },
            ],
            palette,
            fromChoices: false,
            conceptual: false,
          }}
        />,
      ),
    );
    const items = [...host.querySelectorAll('[data-why] li')].filter((li) =>
      li.textContent?.includes('TEST FIXTURE'),
    );
    expect(items).toHaveLength(3);
    const dot = items[0]!.querySelector('[data-why-dot]')!;
    expect(dot.getAttribute('role')).toBe('img');
    expect(dot.getAttribute('aria-label')).toBe(colourName('#a9825f'));
    expect(items[1]!.querySelector('[data-why-dot]')).toBeNull();
    expect(items[2]!.querySelector('[data-why-dot]')).toBeNull();
    expect(text()).not.toContain('#a9825f');
  });
});

async function openProject(p: WorkspaceProject, vastuLines: string[] = []) {
  const f = stubApi(p, vastuLines);
  act(() =>
    root.render(
      <ToastProvider>
        <ProjectWorkspace ai={ctx} features={ON} id={PROJECT} />
      </ToastProvider>,
    ),
  );
  await flush();
  click(host.querySelector('button[aria-expanded="false"][aria-controls]'));
  return f;
}

describe('What Tatva remembers for this room', () => {
  it('empty: the learning line and no Clear', async () => {
    await openProject(project());
    const prefs = host.querySelector('[data-prefs]')!;
    expect(prefs.textContent).toContain(WS['ws.prefs.title']);
    expect(prefs.textContent).toContain(WS['ws.prefs.empty']);
    expect(button(WS['ws.prefs.clear'])).toBeUndefined();
  });

  it('chips by name; removing one sends the whole preferences minus that entry', async () => {
    const f = await openProject(project({ settings: { room_type: 'pooja', preferences: PREFS } }));
    const prefs = host.querySelector('[data-prefs]')!;
    expect([...prefs.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'Japandi',
      'light oak',
      'Not for this room: Art Deco',
      'Earthy',
    ]);
    click(button('Remove light oak'));
    await flush();
    const sent = patches(f);
    expect(sent).toHaveLength(1);
    const p = sent[0]!.settings.preferences as WorkspacePreferences;
    expect(p).toMatchObject({
      liked_styles: ['japandi'],
      disliked_styles: ['art-deco'],
      liked_materials: [],
      avoid_materials: [],
      colour_mood: 'earthy',
    });
    expect(p.updated_at).not.toBe(PREFS.updated_at);
    expect(sent[0]!.settings.room_type).toBe('pooja');
    expect(host.querySelector('[data-prefs]')!.textContent).not.toContain('light oak');
  });

  it('Clear sends every list empty and no colour mood', async () => {
    const f = await openProject(project({ settings: { room_type: 'pooja', preferences: PREFS } }));
    click(button(WS['ws.prefs.clear']));
    await flush();
    expect(patches(f)[0]!.settings.preferences).toMatchObject({
      liked_styles: [],
      disliked_styles: [],
      liked_materials: [],
      avoid_materials: [],
      colour_mood: null,
    });
    expect(host.querySelector('[data-prefs]')!.textContent).toContain(WS['ws.prefs.empty']);
  });

  it('routine saves and Generate never send preferences', async () => {
    const f = await openProject(project({ settings: { room_type: 'pooja', preferences: PREFS } }));
    click([...host.querySelectorAll('[role="radio"]')].find((r) => r.textContent === 'Balcony'));
    await wait(900);
    await flush();
    const sent = patches(f);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.settings.room_type).toBe('balcony');
    expect('preferences' in sent[0]!.settings).toBe(false);
    // The stored chips are still shown after the routine save.
    expect(host.querySelector('[data-prefs]')!.textContent).toContain('Japandi');
    click(host.querySelector('button[data-action]'));
    await flush();
    const gen = f.mock.calls.find((c) => String(c[0]).endsWith('/generations'))!;
    const body = JSON.parse((gen[1] as RequestInit).body as string) as {
      settings: Record<string, unknown>;
    };
    expect('preferences' in body.settings).toBe(false);
  });
});

describe('Vastu guidance (optional)', () => {
  const toggle = () =>
    [...host.querySelectorAll<HTMLInputElement>('input[role="switch"]')].find((i) =>
      i.parentElement?.textContent?.includes(WS['ws.vastu.toggle']),
    )!;

  it('off: the switch only, no panel', async () => {
    await openProject(project());
    expect(toggle().checked).toBe(false);
    expect(host.querySelector('[data-vastu]')).toBeNull();
  });

  it('on: a labelled panel with the lines and always the footer', async () => {
    await openProject(
      project({
        settings: { room_type: 'pooja', vastu: 'on' },
        vastu: { lines: ['TEST FIXTURE: Commonly cited in Vastu: a line.'], footer: VASTU_FOOTER },
      }),
    );
    const panel = host.querySelector('[data-vastu]')!;
    expect(panel.getAttribute('aria-labelledby')).toBeTruthy();
    expect(panel.textContent).toContain(WS['ws.vastu.title']);
    expect(panel.textContent).toContain('TEST FIXTURE: Commonly cited in Vastu: a line.');
    expect(panel.textContent).toContain(VASTU_FOOTER);
    expect(panel.textContent).not.toContain(WS['ws.vastu.none']);
  });

  it('turning it on saves settings.vastu and shows the panel the server answers with', async () => {
    const f = await openProject(project(), ['TEST FIXTURE: a Vastu line.']);
    act(() => toggle().click());
    await wait(900);
    await flush();
    expect(patches(f)[0]!.settings.vastu).toBe('on');
    expect(host.querySelector('[data-vastu]')!.textContent).toContain(
      'TEST FIXTURE: a Vastu line.',
    );
    expect(host.querySelector('[data-vastu-footer]')!.textContent).toBe(VASTU_FOOTER);
  });

  it('no lines: the none line, the footer, and Turn off', async () => {
    const f = await openProject(
      project({
        settings: { room_type: 'utility', vastu: 'on' },
        vastu: { lines: [], footer: VASTU_FOOTER },
      }),
    );
    const panel = host.querySelector('[data-vastu]')!;
    expect(panel.textContent).toContain(WS['ws.vastu.none']);
    expect(panel.textContent).toContain(VASTU_FOOTER);
    click(button(WS['ws.vastu.turn_off']));
    expect(host.querySelector('[data-vastu]')).toBeNull();
    await wait(900);
    await flush();
    expect(patches(f)[0]!.settings.vastu).toBe('off');
  });
});
