import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Text } from 'react-native';
import { AppBar } from './AppBar';
import { useAccountAvatar, useRootBar } from './AccountAvatar';

const mockAuth: { state: unknown } = { state: { kind: 'signed_out' } };
jest.mock('@/lib/auth', () => ({ useAuth: () => ({ state: mockAuth.state }) }));
jest.mock('@/lib/notifications', () => ({
  useBellBadge: () => 0,
  bellLabel: () => 'Notifications',
}));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

const me = (active_role: 'homeowner' | 'professional') => ({
  kind: 'signed_in',
  me: { name: 'Anil Kapoor', active_role },
});

function Bar() {
  return <AppBar {...useRootBar()} />;
}
function Avatar() {
  return <>{useAccountAvatar() ?? null}</>;
}

describe('header avatar (D4)', () => {
  it('a professional gets the avatar, which opens Account', () => {
    mockAuth.state = me('professional');
    render(<Bar />);
    expect(screen.getByLabelText('Notifications')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Account' }));
    expect(router.push).toHaveBeenCalledWith('/account');
  });
  it('a signed-in member gets a Search action that opens universal search (dp-search, C-05)', () => {
    mockAuth.state = me('homeowner');
    render(<Bar />);
    fireEvent.press(screen.getByLabelText('Search'));
    expect(router.push).toHaveBeenCalledWith('/search');
  });
  it('a guest gets no Search action', () => {
    mockAuth.state = { kind: 'signed_out' };
    render(<Bar />);
    expect(screen.queryByLabelText('Search')).toBeNull();
  });
  it('a homeowner keeps Account in the tab bar: bell, no avatar', () => {
    mockAuth.state = me('homeowner');
    render(<Bar />);
    expect(screen.getByLabelText('Notifications')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Account' })).toBeNull();
  });
  it('a guest gets the wordmark alone', () => {
    mockAuth.state = { kind: 'signed_out' };
    render(<Bar />);
    expect(screen.queryByLabelText('Notifications')).toBeNull();
    render(<Avatar />);
    expect(screen.queryByRole('button', { name: 'Account' })).toBeNull();
  });
});

describe('professional root header (D-70-2, D-A1-08)', () => {
  const bell = { icon: 'notifications' as const, label: 'Notifications', onPress: () => undefined };
  const order = () =>
    // Labels in tree order; the first occurrence of each, so a host and its component count once.
    screen.UNSAFE_root.findAll((n) => typeof n.props.accessibilityLabel === 'string')
      .map((n) => n.props.accessibilityLabel as string)
      .filter((l, i, all) => all.indexOf(l) === i);

  it('leads with the avatar, then the wordmark once verified', () => {
    mockAuth.state = me('professional');
    render(<Bar />);
    const labels = order();
    expect(labels.indexOf('Account')).toBeLessThan(labels.indexOf('Tatva'));
    expect(labels.indexOf('Tatva')).toBeLessThan(labels.indexOf('Notifications'));
  });

  it('puts the verification chip after the avatar in place of the wordmark until verified', () => {
    render(
      <AppBar
        variant="root"
        avatar={<Text accessibilityLabel="Account">KR</Text>}
        status={<Text accessibilityLabel="Verification: Pending">Pending</Text>}
        actions={[bell]}
      />,
    );
    expect(screen.queryByLabelText('Tatva')).toBeNull();
    const labels = order();
    expect(labels.indexOf('Account')).toBeLessThan(labels.indexOf('Verification: Pending'));
  });

  it('never draws more than two trailing actions', () => {
    render(
      <AppBar
        variant="root"
        actions={[bell, { ...bell, label: 'Two' }, { ...bell, label: 'Three' }]}
      />,
    );
    expect(screen.getByLabelText('Two')).toBeTruthy();
    expect(screen.queryByLabelText('Three')).toBeNull();
  });

  it('keeps the wordmark leading for a homeowner', () => {
    mockAuth.state = me('homeowner');
    render(<Bar />);
    expect(order()[0]).toBe('Tatva');
  });
});
