import type { FeatureFlagId } from '@tatva/contracts';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { featureOn, useFeatures, useFeaturesLoaded } from '@/lib/features';
import { Button } from './Button';
import { StatusScreen } from './StatusScreen';

/**
 * EC-X-04 (spec 7.6, EC-003): a link to a part of Tatva that is switched off. One copy set for
 * every area; it names no feature that is not public, and offers only "Go home".
 */
export const NOT_AVAILABLE = {
  title: "This part of Tatva isn't available yet.",
  body: 'Everything else on Tatva works as usual.',
  action: 'Go home',
} as const;

export function NotAvailableScreen() {
  return (
    <StatusScreen
      title={NOT_AVAILABLE.title}
      body={NOT_AVAILABLE.body}
      action={<Button label={NOT_AVAILABLE.action} onPress={() => router.replace('/')} />}
    />
  );
}

/**
 * For a route group: nothing until the features answer, then the group when any of `ids` is on
 * (or not set up, whose screens explain), else "Not available". Never a crash or a blank page for
 * a deep link (spec 3.5).
 */
export function FeatureGate({
  ids,
  children,
}: {
  ids: readonly FeatureFlagId[];
  children: ReactNode;
}) {
  const features = useFeatures();
  const loaded = useFeaturesLoaded();
  if (!loaded) return null;
  if (!ids.some((id) => featureOn(features, id))) return <NotAvailableScreen />;
  return <>{children}</>;
}
