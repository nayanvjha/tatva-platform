import { router } from 'expo-router';
import { Ruler } from 'lucide-react-native';
import { ListRow } from '@/components/Display';
import { useDesignEnabled } from '@/lib/design';

/**
 * "Adapt to my room" on an idea (master prompt §4.4): starts a new private room project from the
 * idea. The idea and its professional's project are never changed; the project credits them as
 * the reference only. Hidden while `features.design_studio` is off or for the idea's own maker.
 */
export function AdaptToRoom({ ideaId, own }: { ideaId: string; own: boolean }) {
  const enabled = useDesignEnabled();
  if (!enabled || own) return null;
  return (
    <ListRow
      title="Adapt to my room"
      supporting="Use your room's real size; the layout is checked for fit"
      icon={Ruler}
      onPress={() => router.push(`/design/new?idea=${encodeURIComponent(ideaId)}`)}
    />
  );
}
