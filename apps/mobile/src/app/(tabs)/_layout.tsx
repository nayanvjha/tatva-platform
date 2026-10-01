import { Tabs } from 'expo-router';
import { Compass, UserRound } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TabIcon, tabBarOptions } from '@/components/TabBar';
import { useAuth } from '@/lib/auth';

/**
 * Guest navigation (06 §12.4): Discover and Sign in; signed in, the second tab is Account. Role
 * tabs (homeowner Home, Discover, Messages, Account; professional Home, Messages, Portfolio,
 * Account) arrive with role choice (A-06) and use the same TabBar options.
 */
export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const { state } = useAuth();
  return (
    <Tabs screenOptions={tabBarOptions(insets)}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Discover',
          tabBarIcon: ({ focused }) => <TabIcon icon={Compass} focused={focused} />,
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
