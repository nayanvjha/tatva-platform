import { render } from '@testing-library/react-native';
import { LogIn, UserRound } from 'lucide-react-native';
import type { ReactElement, ReactNode } from 'react';
import TabsLayout from '@/app/(tabs)/_layout';

/**
 * The bars per role (prompt 70.4, A1-PLAN T06, T10): which tabs each person sees, in order, with
 * the Amendment A switches off and on. The layout's Tabs.Screen options are captured, so this proves
 * the routes and their `href` without running the app.
 */

interface Captured {
  name: string;
  title: string;
  hidden: boolean;
  icon: unknown;
}
const mockScreens: Captured[] = [];

jest.mock('expo-router', () => {
  function Tabs({ children }: { children: ReactNode }) {
    return <>{children}</>;
  }
  Tabs.Screen = function Screen({
    name,
    options,
  }: {
    name: string;
    options: { title: string; href?: null; tabBarIcon: (p: { focused: boolean }) => unknown };
  }) {
    mockScreens.push({
      name,
      title: options.title,
      hidden: options.href === null,
      icon: options.tabBarIcon({ focused: false }),
    });
    return null;
  };
  return { Tabs, Redirect: () => null };
});

const mock: { state: unknown; flags: Record<string, boolean> } = {
  state: { kind: 'signed_out' },
  flags: { canvas: false, boards: false, canvas_prefs: false, ai: false },
};
jest.mock('@/lib/auth', () => ({ useAuth: () => ({ state: mock.state }) }));
jest.mock('@/lib/sign-in-flow', () => ({
  useSignInFlow: () => ({ browsing: true }),
  homeFor: () => '/',
}));
jest.mock('@/lib/boards', () => ({ useAppFlags: () => mock.flags }));
jest.mock('@/lib/inbox', () => ({ useBadgeRefresh: jest.fn(), useUnreadBadge: () => 3 }));
jest.mock('@/lib/notifications', () => ({ useBellRefresh: jest.fn() }));
jest.mock('@/components/SignInParts', () => ({ SessionCheck: () => null }));
jest.mock('@/components/TabBar', () => ({
  FloatingTabBar: () => null,
  tabBarOptions: () => ({}),
  TabIcon: () => null,
}));

const member = (active_role: 'homeowner' | 'professional') => ({
  kind: 'signed_in',
  me: {
    id: 'u1',
    status: 'active',
    suspension: null,
    active_role,
    consent: { required: false },
    onboarding: { name_done: true, role_done: true, professional_done: true },
  },
});

function visible(flags: Partial<typeof mock.flags> = {}) {
  mockScreens.length = 0;
  mock.flags = { canvas: false, boards: false, canvas_prefs: false, ai: false, ...flags };
  render(<TabsLayout />);
  return mockScreens.filter((s) => !s.hidden);
}
/** tabBarIcon returns a TabIcon element; its props carry the icon and the badge. */
const propsOf = (s: Captured) => (s.icon as ReactElement<{ icon: unknown; badge?: number }>).props;
const titles = (flags?: Partial<typeof mock.flags>) => visible(flags).map((s) => s.title);

describe('bottom bars per role (70.4)', () => {
  it('guest: Discover, Sign in; with Canvas on, Discover, Canvas, Sign in', () => {
    mock.state = { kind: 'signed_out' };
    expect(titles()).toEqual(['Discover', 'Sign in']);
    // EC-019 (D-EC-11): the tab is called Ideas.
    expect(titles({ canvas: true })).toEqual(['Discover', 'Ideas', 'Sign in']);
  });

  it('guest Sign in uses log-in, a signed-in Account uses user-round', () => {
    mock.state = { kind: 'signed_out' };
    const guest = visible().find((s) => s.name === 'account')!;
    mock.state = member('homeowner');
    const homeowner = visible().find((s) => s.name === 'account')!;
    expect(propsOf(guest).icon).toBe(LogIn);
    expect(propsOf(homeowner).icon).toBe(UserRound);
  });

  it('homeowner: Home, Discover, Messages, Account; Canvas joins after Discover', () => {
    mock.state = member('homeowner');
    expect(titles()).toEqual(['Home', 'Discover', 'Messages', 'Account']);
    expect(titles({ boards: true })).toEqual(['Home', 'Discover', 'Ideas', 'Messages', 'Account']);
  });

  it('professional: Home, Discover, Messages, Portfolio; Account only from the header', () => {
    mock.state = member('professional');
    expect(titles()).toEqual(['Home', 'Discover', 'Messages', 'Portfolio']);
    expect(titles({ canvas: true, boards: true })).toEqual([
      'Home',
      'Discover',
      'Ideas',
      'Messages',
      'Portfolio',
    ]);
    // The route stays for the avatar and links.
    expect(mockScreens.some((s) => s.name === 'account' && s.hidden)).toBe(true);
  });

  it('badges only Messages, never Canvas', () => {
    mock.state = member('homeowner');
    const shown = visible({ canvas: true });
    const badged = shown.filter((s) => propsOf(s).badge);
    expect(badged.map((s) => s.title)).toEqual(['Messages']);
  });

  it('never shows more than five tabs, whatever is switched on (no sixth item, 70.4)', () => {
    for (const role of ['homeowner', 'professional'] as const) {
      mock.state = member(role);
      expect(
        titles({ canvas: true, boards: true, canvas_prefs: true, ai: true }).length,
      ).toBeLessThanOrEqual(5);
    }
  });
});
