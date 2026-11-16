import { useLocalSearchParams } from 'expo-router';
import { PlanViewerScreen } from '@/components/plans/PlanScreens';

/**
 * DS-041 item 12 and BF-151 item 10: `tatva://plans/<id>` opens the viewer, and
 * `tatva://plans/<id>?ask=1` opens it with "Ask about this plan" open.
 */
export default function PlanViewerRoute() {
  const { id, ask, from } = useLocalSearchParams<{ id: string; ask?: string; from?: string }>();
  return <PlanViewerScreen id={id} ask={ask === '1'} from={from === 'list' ? 'list' : 'link'} />;
}
