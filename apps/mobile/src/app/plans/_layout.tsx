import { Redirect, Stack } from 'expo-router';
import { useAuth } from '@/lib/auth';
import { usePlanViewerEnabled } from '@/lib/plans';
import { color } from '@/theme';

/**
 * BF-151 / DS-041 item 2: the home plan viewer's route group (`plans`, not Track C's `studio`).
 * It shows nothing until `GET /app/features` answers and the session is known; signed out, or with
 * `plan_app_viewer` off, it goes home with no error screen (BF-151 section 14), so a deep link or
 * a push never reaches a screen whose reads would fail.
 */
export default function PlansLayout() {
  const { state } = useAuth();
  const enabled = usePlanViewerEnabled();
  if (state.kind === 'loading' || (state.kind === 'signed_in' && enabled === null)) return null;
  if (state.kind !== 'signed_in' || !enabled) return <Redirect href="/" />;
  return (
    <Stack
      screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.bgPage } }}
    />
  );
}
