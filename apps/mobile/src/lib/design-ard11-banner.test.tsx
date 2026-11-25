import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { DesignProject, DesignScene } from '@tatva/contracts';
import { createBlankScene, measurement, upgradeScene, validateScene } from '@tatva/design';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ApproximateBanner, ApproximateLabel } from '@/components/design/ApproximateBanner';
import { DesignEditor } from '@/components/design/DesignEditor';
import { DesignProjectScreen } from '@/components/design/DesignScreens';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';

/**
 * ARD 11 (prompt 11 E "Frontend app" 2, I.5): the room designer says "Approximate layout from a
 * photo" on a room made from a photo until every room size is confirmed on site, and says nothing
 * on any other room. Every size below is a TEST FIXTURE.
 */

type Opts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
  Redirect: () => null,
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));

const ID = '00000000-0000-4000-8000-000000001101';
const BANNER =
  'Approximate layout from a photo. Sizes are what you typed; positions are guesses from the photo.';
const LABEL = 'Approximate layout from a photo';

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (node: ReactNode) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>{node}</ToastProvider>
    </SafeAreaProvider>,
  );
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
};

function scene(kind: 'from_photo' | 'blank', onSite: boolean): DesignScene {
  const size = (v: number) =>
    onSite ? measurement(v, 'tape', { onSite: true }) : measurement(v, 'typed_by_user');
  return createBlankScene({
    name: 'Bedroom from photo',
    roomType: 'bedroom',
    width: size(3_600),
    depth: size(3_000),
    ceilingHeight: size(2_900),
    origin:
      kind === 'from_photo'
        ? { kind: 'from_photo', idea_id: null, strategy: 'approximate_from_photo' }
        : { kind: 'blank', idea_id: null, strategy: null },
  });
}

function project(s: DesignScene): DesignProject {
  return {
    id: ID,
    title: 'Bedroom from photo',
    room_type: 'bedroom',
    visibility: 'private',
    version: 1,
    scene: s,
    validation: validateScene(s),
    attribution: null,
    created_at: '2026-11-25T08:00:00.000Z',
    updated_at: '2026-11-25T08:00:00.000Z',
  };
}

beforeEach(() => {
  mockRequest.mockReset();
  mockRequest.mockRejectedValue(new Error('not in this test'));
});

describe('ApproximateBanner and ApproximateLabel', () => {
  it('show for a room from a photo with estimated sizes (v1 and v2 scenes)', () => {
    for (const s of [scene('from_photo', false), upgradeScene(scene('from_photo', false))]) {
      const view = render(
        <>
          <ApproximateBanner scene={s} />
          <ApproximateLabel scene={s} />
        </>,
      );
      expect(screen.getByText(BANNER)).toBeTruthy();
      expect(screen.getByTestId('approximate-label')).toHaveTextContent(LABEL);
      view.unmount();
    }
  });

  it('hide once width, depth and ceiling are all site verified', () => {
    const s = scene('from_photo', true);
    expect(s.room.width.state).toBe('site_verified');
    expect(s.room.ceiling_height.state).toBe('site_verified');
    render(
      <>
        <ApproximateBanner scene={s} />
        <ApproximateLabel scene={s} />
      </>,
    );
    expect(screen.queryByTestId('approximate-banner')).toBeNull();
    expect(screen.queryByTestId('approximate-label')).toBeNull();
  });

  it('stay while only some sizes are confirmed', () => {
    const s = scene('from_photo', false);
    s.room.width = measurement(3_600, 'tape', { onSite: true });
    render(<ApproximateBanner scene={s} />);
    expect(screen.getByTestId('approximate-banner')).toBeTruthy();
  });

  it('hide for a blank room and for no scene', () => {
    render(
      <>
        <ApproximateBanner scene={scene('blank', false)} />
        <ApproximateLabel scene={scene('blank', false)} />
        <ApproximateBanner scene={null} />
      </>,
    );
    expect(screen.queryByTestId('approximate-banner')).toBeNull();
    expect(screen.queryByTestId('approximate-label')).toBeNull();
  });
});

describe('room designer screens', () => {
  it('DS-03 shows the persistent banner on a room from a photo', async () => {
    const p = project(scene('from_photo', false));
    mockRequest.mockImplementation((path) => {
      if (path === `/design/projects/${ID}`) return Promise.resolve(p);
      return Promise.reject(new Error(`unexpected ${path}`));
    });
    wrap(<DesignProjectScreen id={ID} />);
    await flush();
    expect(screen.getByText(BANNER)).toBeTruthy();
  });

  it('DS-03 shows no banner on a blank room', async () => {
    const p = project(scene('blank', false));
    mockRequest.mockImplementation((path) => {
      if (path === `/design/projects/${ID}`) return Promise.resolve(p);
      return Promise.reject(new Error(`unexpected ${path}`));
    });
    wrap(<DesignProjectScreen id={ID} />);
    await flush();
    expect(screen.getByTestId('room-summary')).toBeTruthy();
    expect(screen.queryByText(BANNER)).toBeNull();
  });

  it('DS-04 shows the banner, and the 3D view header carries the label', async () => {
    wrap(<DesignEditor project={project(scene('from_photo', false))} onSaved={() => undefined} />);
    await flush();
    expect(screen.getByText(BANNER)).toBeTruthy();
    expect(screen.queryByTestId('approximate-label')).toBeNull();
    fireEvent.press(screen.getByText('3D'));
    expect(screen.getByTestId('approximate-label')).toHaveTextContent(LABEL);
    expect(screen.getByTestId('iso-view')).toBeTruthy();
  });

  it('DS-04 on a blank room has neither', async () => {
    wrap(<DesignEditor project={project(scene('blank', false))} onSaved={() => undefined} />);
    await flush();
    expect(screen.queryByText(BANNER)).toBeNull();
    fireEvent.press(screen.getByText('3D'));
    expect(screen.queryByTestId('approximate-label')).toBeNull();
  });
});
