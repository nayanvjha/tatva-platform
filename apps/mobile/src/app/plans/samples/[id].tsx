import { useLocalSearchParams } from 'expo-router';
import { SampleCaptureScreen } from '@/components/plans/SampleCaptureScreen';

/**
 * Scenario 2 W3.02: a plan's specification lines and their physical samples (record the photo at
 * site; the homeowner approves). Opened from the plan viewer and the notices NTF-91 and NTF-92 open
 * the plan. Checked by the founder's walks on the iPhone (TestFlight) and the low-end Android only.
 */
export default function PlanSamplesRoute() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  return <SampleCaptureScreen planId={id} />;
}
