import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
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
