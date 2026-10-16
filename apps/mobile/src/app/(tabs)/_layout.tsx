import { Redirect, Tabs } from 'expo-router';
import { Compass, House, Images, MessageCircle, UserRound } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TabIcon, tabBarOptions } from '@/components/TabBar';
import { useAuth } from '@/lib/auth';

/**
 * Bottom navigation per role (06 §12.4, scope §5.4):
 * guest: Discover, Sign in; homeowner: Home, Discover, Messages, Account;
 * professional: Home, Messages, Portfolio, Account. Hidden tabs keep their routes for deep links.
 */
export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const { state } = useAuth();
  const role = state.kind === 'signed_in' ? state.me.active_role : null;
  // A restricted account has its own screen (A-17, A-20); the tabs never show behind it. A
  // suspended account with a deletion pending stays on A-17, which shows the deletion banner.
  if (
    state.kind === 'signed_in' &&
    (state.me.status === 'suspended' || state.me.suspension !== null)
  )
    return <Redirect href="/suspended" />;
  if (state.kind === 'signed_in' && state.me.status === 'deletion_pending')
    return <Redirect href="/account/delete" />;
  const show = (visible: boolean) => (visible ? {} : { href: null });
  return (
    <Tabs screenOptions={tabBarOptions(insets)}>
      <Tabs.Screen
        name="home"
        options={{
          title: 'Home',
          ...show(role !== null),
          tabBarIcon: ({ focused }) => <TabIcon icon={House} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="index"
        options={{
          title: 'Discover',
          ...show(role !== 'professional'),
          tabBarIcon: ({ focused }) => <TabIcon icon={Compass} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="messages"
        options={{
          title: 'Messages',
          ...show(role !== null),
          tabBarIcon: ({ focused }) => <TabIcon icon={MessageCircle} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="portfolio"
        options={{
          title: 'Portfolio',
          ...show(role === 'professional'),
          tabBarIcon: ({ focused }) => <TabIcon icon={Images} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="account"
        options={{
          title: state.kind === 'signed_in' ? 'Account' : 'Sign in',
          tabBarIcon: ({ focused }) => <TabIcon icon={UserRound} focused={focused} />,
        }}
      />
    </Tabs>
  );
}
