import { Redirect, Stack } from 'expo-router';
import { useDesignEnabled } from '@/lib/design';
import { color } from '@/theme';

/**
 * The design studio route group (26-AI-DESIGN-PLATFORM). It shows nothing until
 * `GET /design/status` answers, and leaves for the home screen while `features.design_studio` is
 * off, so a deep link never reaches a screen whose routes answer 404.
 */
export default function DesignLayout() {
  const enabled = useDesignEnabled();
  if (enabled === null) return null;
  if (!enabled) return <Redirect href="/" />;
  return (
    <Stack
      screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.bgPage } }}
    />
  );
}
