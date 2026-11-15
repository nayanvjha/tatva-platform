import { Stack } from 'expo-router';
import { FeatureGate } from '@/components/NotAvailable';
import { color } from '@/theme';

/**
 * The AI route group (MB-8 T17). The root stack registers it only while `features.ai` is on
 * (`Stack.Protected`, AC-1). EC-003: a deep link that arrives after the switch went off shows "Not
 * available" (spec 7.6), read from the one route `GET /app/features`.
 */
export default function AiLayout() {
  return (
    <FeatureGate ids={['ai']}>
      <Stack
        screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.bgPage } }}
      />
    </FeatureGate>
  );
}
