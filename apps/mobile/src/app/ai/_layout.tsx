import { Redirect, Stack } from 'expo-router';
import { useAppFlags } from '@/lib/boards';
import { color } from '@/theme';

/**
 * The AI route group (MB-8 T17). The root stack registers it only while `features.ai` is on
 * (`Stack.Protected`, AC-1); this layout also answers a deep link that arrives before the flags
 * do, or after the switch went off, by leaving for Discover.
 */
export default function AiLayout() {
  const flags = useAppFlags();
  if (!flags.ai) return <Redirect href="/" />;
  return (
    <Stack
      screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.bgPage } }}
    />
  );
}
