import { render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import CanvasTab from '@/app/(tabs)/canvas';
import TabsLayout from '@/app/(tabs)/_layout';
import { AiCanvasHero } from '@/components/ai/AiCanvasHero';

/**
 * The flags-off regression (A1 definition of done, A1-PLAN T10 and T20): with every `features.*`
 * switch off, no Amendment A surface shows for any role, so the core MVP can ship alone. Home with
 * every switch off (no Canvas door, no Design with AI band, no board or AI rows) is proved in
 * `home-h11.test.tsx`, P-10's boards block in `pro-boards-block.test.tsx`, A-09 without AI rows
 * in `ai-flags.test.tsx`, and an AI link leaving for Discover by the AI layout (MB-8).
 */

const mockTitles: string[] = [];
const mockRedirects: string[] = [];
jest.mock('expo-router', () => {
  function Tabs({ children }: { children: ReactNode }) {
    return <>{children}</>;
  }
  Tabs.Screen = function Screen({ options }: { options: { title: string; href?: null } }) {
    if (options.href !== null) mockTitles.push(options.title);
    return null;
  };
  return {
    Tabs,
    Redirect: ({ href }: { href: string }) => {
      mockRedirects.push(href);
      return null;
    },
    router: { push: jest.fn() },
  };
});

const mock: { state: unknown } = { state: { kind: 'signed_out' } };
jest.mock('@/lib/auth', () => ({ useAuth: () => ({ state: mock.state }) }));
jest.mock('@/lib/sign-in-flow', () => ({
  useSignInFlow: () => ({ browsing: true }),
  homeFor: () => '/',
}));
jest.mock('@/lib/boards', () => ({
  useAppFlags: () => ({ canvas: false, boards: false, canvas_prefs: false, ai: false }),
}));
jest.mock('@/lib/inbox', () => ({ useBadgeRefresh: jest.fn(), useUnreadBadge: () => 0 }));
jest.mock('@/lib/notifications', () => ({
  useBellRefresh: jest.fn(),
  useBellBadge: () => 0,
  bellLabel: () => 'Notifications',
}));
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
    name: 'Priya Mehta',
    status: 'active',
    suspension: null,
    active_role,
    consent: { required: false },
    onboarding: { name_done: true, role_done: true, professional_done: true },
  },
});

describe('every Amendment A switch off', () => {
  it.each([
    ['guest', { kind: 'signed_out' }],
    ['homeowner', member('homeowner')],
    ['professional', member('professional')],
  ])('%s: no Canvas tab', (_who, state) => {
    mock.state = state;
    mockTitles.length = 0;
    render(<TabsLayout />);
    expect(mockTitles.length).toBeGreaterThan(0);
    expect(mockTitles).not.toContain('Ideas');
  });

  it('the Canvas route sends the person to Discover', () => {
    mock.state = member('homeowner');
    mockRedirects.length = 0;
    render(<CanvasTab />);
    expect(mockRedirects).toEqual(['/']);
  });

  it('no Design with Tatva AI entry', () => {
    render(<AiCanvasHero />);
    expect(screen.queryByText('Design with Tatva AI')).toBeNull();
    expect(screen.toJSON()).toBeNull();
  });
});
