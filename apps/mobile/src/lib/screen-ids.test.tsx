import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ScreenId } from '@tatva/contracts';
import { renderHook } from '@testing-library/react-native';
import { ROUTE_SCREENS, routeKey, useRouteScreenViews } from './screen-ids';

const mockTrack = jest.fn<void, unknown[]>();
let mockSegments: string[] = [];
jest.mock('./analytics', () => ({
  track: (...args: unknown[]) => {
    mockTrack(...args);
  },
}));
jest.mock('expo-router', () => ({ useSegments: () => mockSegments }));

const APP = join(__dirname, '..', 'app');

/** Every route file under `app/`, skipping layouts, the not-found page and `dev/`. */
function routeFiles(dir = APP): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return entry === 'dev' ? [] : routeFiles(path);
    if (!entry.endsWith('.tsx') || entry.startsWith('_layout') || entry.startsWith('+')) return [];
    return [path];
  });
}
const keyOf = (file: string) =>
  routeKey(
    relative(APP, file)
      .replace(/\.tsx$/, '')
      .split('/'),
  );

/** Where a `'self'` route records its own id (D-P15-07). */
const SELF_SOURCES: Record<string, string[]> = {
  // H-10 or H-11 from HomeownerHome once it knows its face (A1); P-10 and P-01 from the route.
  '(tabs)/home': ['app/(tabs)/home.tsx', 'components/home/HomeownerHome.tsx'],
  '(tabs)/canvas': ['components/ideas/IdeasFeed.tsx', 'components/boards/MyBoards.tsx'],
  boards: ['components/boards/MyBoards.tsx'],
  // TB-11: AI-07, AI-08 or AI-09 from the tool in the route.
  'pro-tools/[conversationId]/[tool]': ['app/pro-tools/[conversationId]/[tool].tsx'],
};

describe('screen ids for every route (ANALYTICS-005, MVP-D-040; P15 7.9)', () => {
  it('maps every route file, and every mapped route exists', () => {
    const keys = routeFiles().map(keyOf);
    expect(keys.filter((k) => !(k in ROUTE_SCREENS))).toEqual([]);
    expect(Object.keys(ROUTE_SCREENS).filter((k) => !keys.includes(k))).toEqual([]);
  });

  it('uses only canonical screen ids', () => {
    for (const id of Object.values(ROUTE_SCREENS)) {
      if (typeof id === 'string' && id !== 'self')
        expect(ScreenId.safeParse(id).success).toBe(true);
      else expect([null, 'self']).toContain(id);
    }
  });

  it('records exactly one screen_viewed per route entered, with its id', () => {
    for (const [key, id] of Object.entries(ROUTE_SCREENS)) {
      mockTrack.mockClear();
      mockSegments = key.split('/');
      const { rerender, unmount } = renderHook(() => useRouteScreenViews());
      rerender({});
      const calls = mockTrack.mock.calls.filter((c) => c[0] === 'screen_viewed');
      if (typeof id === 'string' && id !== 'self') {
        expect(calls).toEqual([['screen_viewed', {}, id]]);
      } else {
        expect(calls).toEqual([]);
      }
      unmount();
    }
  });

  it('reads an index segment as its folder', () => {
    expect(routeKey(['boards', '[id]', 'index'])).toBe('boards/[id]');
    expect(routeKey(['(tabs)', 'index'])).toBe('(tabs)');
  });

  it('has every self-recording route call useScreenViewed itself', () => {
    for (const [key, id] of Object.entries(ROUTE_SCREENS)) {
      if (id !== 'self') continue;
      const sources = SELF_SOURCES[key];
      expect(sources).toBeDefined();
      for (const file of sources!) {
        expect(readFileSync(join(__dirname, '..', file), 'utf8')).toMatch(/useScreenViewed\(/);
      }
    }
  });

  it('leaves no fixed route recording a second time from its screen', () => {
    const allowed = new Set(Object.values(SELF_SOURCES).flat());
    const recorders = (dir: string): string[] =>
      readdirSync(dir).flatMap((entry) => {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) return recorders(path);
        if (!/\.tsx?$/.test(entry) || /\.test\./.test(entry)) return [];
        return /useScreenViewed\(/.test(readFileSync(path, 'utf8')) ? [path] : [];
      });
    const src = join(__dirname, '..');
    const found = recorders(src)
      .map((p) => relative(src, p))
      .filter((p) => p !== 'lib/analytics.ts');
    expect(found.filter((p) => !allowed.has(p))).toEqual([]);
  });
});
