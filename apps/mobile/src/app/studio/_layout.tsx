import { Redirect, Stack } from 'expo-router';
import { useStudioStatus } from '@/lib/studio';
import { color } from '@/theme';

/**
 * The Design Studio group (28-DESIGN-STUDIO Phase 1): ST-01 feed, ST-02 design detail and ST-03
 * search (TC-2). A deep link that arrives after `GET /studio/status` answered "off" leaves for
 * Discover; before the answer the screens load, and the API's 404 draws their error states.
 */
export default function StudioLayout() {
  const studio = useStudioStatus();
  if (studio.loaded && !studio.enabled) return <Redirect href="/" />;
  return (
    <Stack
      screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.bgPage } }}
    />
  );
}
