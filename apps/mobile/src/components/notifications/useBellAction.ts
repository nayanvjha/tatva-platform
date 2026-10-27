import { router } from 'expo-router';
import { Bell } from 'lucide-react-native';
import { bellLabel, useBellBadge } from '@/lib/notifications';
import type { AppBarAction } from '../AppBar';

/** The bell for the A-09 bar and root headers (D-P11-11): its count and "Notifications, {n} unread". */
export function useBellAction(): AppBarAction {
  const count = useBellBadge();
  return {
    icon: Bell,
    label: bellLabel(count),
    badge: count,
    onPress: () => router.push('/notifications'),
  };
}
