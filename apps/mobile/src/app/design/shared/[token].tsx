import { useLocalSearchParams } from 'expo-router';
import { SharedDesignScreen } from '@/components/design/DesignScreens';

/** DS-05 a shared, view-only room design. */
export default function SharedDesignRoute() {
  const { token } = useLocalSearchParams<{ token: string }>();
  return <SharedDesignScreen token={String(token)} />;
}
