// @vitest-environment jsdom
import {
  deriveRoomFindings,
  summariseRoomReading,
  type RoomReadingV3,
  type WorkspaceReading,
} from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seriousViolations } from '@/components/plan-studio/a11y/axe-check';
import { ReadingPanel, type ReadingPanelProps } from './ReadingPanel';
import { pollBusy, pollSignature } from './workspace-model';

/**
 * ARD 05: "Your room" on the web. The reading is a TEST FIXTURE shaped like the API's
 * `WorkspaceReading`; nothing here is real AI output.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const conf = (level: 'high' | 'medium' | 'low', score: number) => ({ level, score });
const V3: RoomReadingV3 = {
  room_type_guess: 'living',
  space_impression: 'medium',
  walls: [
    { side: 'left', visible: 'full', finish: 'paint', colour: null, confidence: conf('high', 0.9) },
  ],
  windows: [
    {
      kind: 'window',
      wall: 'left',
      horizontal: 'left',
      box: [0.1, 0.1, 0.3, 0.5],
      covering: null,
      confidence: conf('medium', 0.5),
    },
    {
      kind: 'window',
      wall: 'left',
      horizontal: 'centre',
      box: null,
      covering: null,
      confidence: conf('high', 0.8),
    },
  ],
  doors: [
    {
      kind: 'door',
      wall: 'right',
      horizontal: 'right',
      box: null,
      covering: null,
      confidence: conf('low', 0.2),
    },
  ],
  ceiling: { type: 'flat', finish: null, fixtures: [], confidence: conf('medium', 0.5) },
  floor: {
    material: 'vitrified-tile',
    finish: 'polished',
    pattern: null,
    confidence: conf('high', 0.78),
  },
  features: [],
  furniture: [
    {
      category: 'sofa',
      material: null,
      condition: 'good',
      box: [0.3, 0.5, 0.7, 0.85],
      confidence: conf('high', 0.92),
    },
    {
      category: 'tv-unit',
      material: null,
      condition: 'unclear',
      box: null,
      confidence: conf('low', 0.3),
    },
  ],
  materials: [],
  lighting: {
    sources: [],
    natural_light_direction: 'from_left',
    time_of_day_guess: 'day',
    confidence: conf('high', 0.8),
  },
  camera: {
    height: 'eye_level',
    lens: 'wide',
    position: 'corner',
    horizon_y: 0.46,
    confidence: conf('medium', 0.6),
  },
  occlusions: [],
  relationships: [],
  field_confidence: {
    room_type: conf('high', 0.9),
    walls: conf('high', 0.8),
    openings: conf('high', 0.75),
    ceiling: conf('medium', 0.5),
    floor: conf('high', 0.78),
    furniture: conf('high', 0.85),
    lighting: conf('high', 0.8),
    camera: conf('medium', 0.6),
  },
  uncertainty_notes: [],
  extensions: { segmentation: null, depth: null },
};

const reading = (over: Partial<WorkspaceReading> = {}): WorkspaceReading => ({
  run_id: '00000000-0000-4000-8000-000000000009',
  status: 'done',
  version: 3,
  prompt_version: 'p3',
  v3: V3,
  findings: deriveRoomFindings(V3),
  edits: {},
  summary: summariseRoomReading(V3),
  provenance: null,
  refusal: null,
  error_code: null,
  use_returned: false,
  can_retry: false,
  ...over,
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function render(over: Partial<ReadingPanelProps> = {}) {
  const props: ReadingPanelProps = {
    reading: reading(),
    hasPhoto: true,
    notSetUp: false,
    offline: false,
    busy: false,
    onRetry: vi.fn(),
    onCancel: vi.fn(),
    onEdit: vi.fn().mockResolvedValue(true),
    onChooseAnother: vi.fn(),
    ...over,
  };
  act(() => root.render(<ReadingPanel {...props} />));
  return props;
}
const text = () => host.textContent ?? '';
const button = (name: string) =>
  [...host.querySelectorAll('button')].find(
    (b) => b.getAttribute('aria-label') === name || b.textContent === name,
  );

describe('ReadingPanel (web)', () => {
  it('done: summary, chips with only the three confidence words, and no digit or %', async () => {
    render();
    expect(host.querySelector('[data-testid="reading-summary"]')!.textContent).toContain(
      'A living room seen at eye level from a corner.',
    );
    const area = host.querySelector('[data-testid="reading-chips"]')!.textContent;
    expect(area).toContain('Clearly visible');
    expect(area).toContain('Partly visible');
    expect(area).toContain('Guessed');
    expect(area).toContain('Two windows on the left');
    expect(area).toContain('One door on the right');
    expect(text()).not.toMatch(/\d|%/);
    expect(await seriousViolations(host)).toEqual([]);
  });

  it('each chip has an accessible label with its words; low chips are dashed', () => {
    render();
    const windows = [...host.querySelectorAll('[aria-label]')].find((e) =>
      e.getAttribute('aria-label')!.startsWith('Two windows on the left'),
    )!;
    expect(windows.getAttribute('aria-label')).toBe('Two windows on the left, partly visible');
    const door = [...host.querySelectorAll('[aria-label]')].find((e) =>
      e.getAttribute('aria-label')!.startsWith('One door'),
    )!;
    expect(door.className).toMatch(/readingChipLow/);
  });

  it('tapping a chip opens a select; saving sends the correction', async () => {
    const props = render();
    act(() => button('Floor: vitrified tile, clearly visible')!.click());
    const select = host.querySelector('[data-testid="reading-editor"] select') as HTMLSelectElement;
    expect(select.value).toBe('vitrified-tile');
    act(() => {
      select.value = 'marble';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      (host.querySelector('[data-testid="reading-editor"]') as HTMLFormElement).requestSubmit();
      await Promise.resolve();
    });
    expect(props.onEdit).toHaveBeenCalledWith({ floor: { material: 'marble' } });
  });

  it('furniture can be removed and added', async () => {
    const props = render();
    act(() => button('Sofa, clearly visible')!.click());
    await act(async () => {
      button('Not in my room')!.click();
      await Promise.resolve();
    });
    expect(props.onEdit).toHaveBeenCalledWith({ furniture: { add: [], remove: ['sofa'] } });
  });

  it('an edited chip says "Edited by you"', () => {
    render({
      reading: reading({
        edits: { room_type: 'study' },
        summary: summariseRoomReading(V3, { room_type: 'study' }),
      }),
    });
    expect(button('Study, edited by you')).toBeDefined();
    expect(text()).toContain('A study seen at eye level from a corner.');
  });

  it('reading, not started, failed, refused, partly read, not set up and offline', () => {
    render({ reading: reading({ status: 'running', v3: null, summary: [] }) });
    expect(text()).toContain('Reading your room');
    expect(button('Cancel')).toBeDefined();

    render({ reading: null });
    expect(text()).toContain('Reading your room');

    const failed = render({
      reading: reading({
        status: 'failed',
        v3: null,
        summary: [],
        use_returned: true,
        can_retry: true,
      }),
    });
    expect(text()).toContain('We could not read this photo.');
    expect(text()).toContain('Nothing was used up.');
    act(() => button('Read again')!.click());
    expect(failed.onRetry).toHaveBeenCalled();

    render({ reading: reading({ status: 'failed', v3: null, summary: [], use_returned: false }) });
    expect(text()).not.toContain('Nothing was used up.');

    const refused = render({ reading: reading({ refusal: 'person', v3: null, summary: [] }) });
    expect(text()).toContain('This photo shows a person.');
    act(() => button('Choose another photo')!.click());
    expect(refused.onChooseAnother).toHaveBeenCalled();

    const low = {
      ...V3,
      field_confidence: {
        ...V3.field_confidence,
        room_type: conf('low', 0.1),
        walls: conf('low', 0.1),
        floor: conf('low', 0.1),
      },
    };
    render({ reading: reading({ v3: low, can_retry: true }) });
    expect(text()).toContain('Some parts were hard to see');
    expect(button('Read again')).toBeDefined();

    render({ reading: null, notSetUp: true });
    expect(text()).toContain('Room reading is not set up yet');

    render({ offline: true });
    expect(text()).toContain('You are offline.');
    expect(host.querySelector('[data-testid="reading-chips"] button')).toBeNull();
  });

  it('an older (v2) reading offers Read again only when the rule allows it', () => {
    render({
      reading: reading({
        version: 2,
        prompt_version: 'p2',
        v3: null,
        summary: [],
        can_retry: true,
      }),
    });
    expect(text()).toContain('Read again for more detail');
    expect(button('Read again')).toBeDefined();
  });
});

describe('the one poller watches the reading too', () => {
  it('is busy while the reading runs and its signature changes with the status', () => {
    const base = { runs: [], reading: reading({ status: 'running', v3: null }) } as never;
    expect(pollBusy(base)).toBe(true);
    const done = { runs: [], reading: reading() } as never;
    expect(pollBusy(done)).toBe(false);
    expect(pollSignature(base)).not.toBe(pollSignature(done));
  });
});
