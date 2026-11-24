import { Redirect, Stack, useSegments } from 'expo-router';
import { useAuth } from '@/lib/auth';
import { usePlanViewerEnabled } from '@/lib/plans';
import { plansRouteDecision } from '@/lib/plans-route';
import { color } from '@/theme';

/**
 * BF-151 / DS-041 item 2: the home plan viewer's route group (`plans`, not Track C's `studio`).
 * It shows nothing until `GET /app/features` answers and the session is known; signed out, or with
 * `plan_app_viewer` off, it goes home with no error screen (BF-151 section 14), so a deep link or
 * a push never reaches a screen whose reads would fail. G-03: a professional's site visit
 * (`plans/visit/[visitId]`, notice NTF-82) is the one exception to the switch; it still needs a
 * signed-in member (`plansRouteDecision`).
 */
export default function PlansLayout() {
  const { state } = useAuth();
  const enabled = usePlanViewerEnabled();
  const segments = useSegments();
  const decision = plansRouteDecision({ auth: state.kind, viewerEnabled: enabled, segments });
  if (decision === 'wait') return null;
  if (decision === 'home') return <Redirect href="/" />;
  return (
    <Stack
      screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.bgPage } }}
    />
  );
}
