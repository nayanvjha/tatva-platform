import { useLocalSearchParams } from 'expo-router';
import { SiteVisitScreen } from '@/components/plans/SiteVisitScreen';

/**
 * BF-141 item 7 (DS-055): a professional's site visit, under `app/plans/` (not Track C's
 * `app/studio/`). Opened from the in-app notice NTF-82 (`/plans/visit/{id}`). Checked by the
 * founder's walks on the iPhone (TestFlight) and the low-end Android phone only.
 */
export default function SiteVisitRoute() {
  const { visitId = '' } = useLocalSearchParams<{ visitId: string }>();
  return <SiteVisitScreen visitId={visitId} />;
}
