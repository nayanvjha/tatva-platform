import { fireEvent, render, screen } from '@testing-library/react-native';
import { Compass, House, MessageCircle } from 'lucide-react-native';
import { FloatingTabBar, TabIcon, tabBarHeight } from './TabBar';

function setup(index = 0) {
  const routes = [
    { key: 'home-1', name: 'home' },
    { key: 'index-1', name: 'index' },
    { key: 'account-1', name: 'account' },
    { key: 'messages-1', name: 'messages' },
  ];
  const icon = (i: typeof House) =>
    function Icon({ focused }: { focused: boolean }) {
      return <TabIcon icon={i} focused={focused} />;
    };
  const descriptors = {
    'home-1': { options: { title: 'Home', tabBarIcon: icon(House) } },
    'index-1': { options: { title: 'Discover', tabBarIcon: icon(Compass) } },
    // expo-router's `href: null`
    'account-1': { options: { title: 'Account', tabBarItemStyle: { display: 'none' } } },
    'messages-1': { options: { title: 'Messages', tabBarIcon: icon(MessageCircle) } },
  };
  const emit = jest.fn(() => ({ defaultPrevented: false }));
  const navigate = jest.fn();
  const props = {
    state: { index, routes, key: 'tabs', routeNames: routes.map((r) => r.name), type: 'tab' },
    descriptors,
    navigation: { emit, navigate },
    insets: { top: 0, left: 0, right: 0, bottom: 34 },
  } as unknown as Parameters<typeof FloatingTabBar>[0];
  render(<FloatingTabBar {...props} />);
  return { emit, navigate };
}

describe('floating tab bar (D-TB-01)', () => {
  it('draws only visible tabs, marks the selected one and navigates on press', () => {
    const { emit, navigate } = setup(0);
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.props.accessibilityLabel as string)).toEqual([
      'Home',
      'Discover',
      'Messages',
    ]);
    expect(screen.getByRole('tab', { name: 'Home' }).props.accessibilityState).toEqual({
      selected: true,
    });
    fireEvent.press(screen.getByRole('tab', { name: 'Messages' }));
    expect(emit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'tabPress', target: 'messages-1' }),
    );
    expect(navigate).toHaveBeenCalledWith('messages', undefined);
  });

  it('re-pressing the current tab emits tabPress without navigating (scroll to top)', () => {
    const { emit, navigate } = setup(1);
    fireEvent.press(screen.getByRole('tab', { name: 'Discover' }));
    expect(emit).toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('sits above the home indicator and keeps a floor on phones without one', () => {
    expect(tabBarHeight({ top: 0, left: 0, right: 0, bottom: 34 })).toBe(8 + 64 + 26);
    expect(tabBarHeight({ top: 0, left: 0, right: 0, bottom: 0 })).toBe(8 + 64 + 12);
  });
});
