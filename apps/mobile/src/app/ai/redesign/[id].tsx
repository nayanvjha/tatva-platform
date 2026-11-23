import { useLocalSearchParams } from 'expo-router';
import { RoomRedesign } from '@/components/ai/RoomRedesign';
import { RedesignHandOff } from '@/components/ai-workspace/WorkspaceHandOff';

/**
 * EC-009 redesign: `new` with `?set=` starts one from a saved room; a run id opens one. ARD 04B:
 * while `ai_workspace` is on, both hand off into an AI Redesign project instead.
 */
export default function RoomRedesignRoute() {
  const { id, set } = useLocalSearchParams<{ id: string; set?: string }>();
  const old = id === 'new' ? <RoomRedesign setId={set} /> : <RoomRedesign runId={id} />;
  return <RedesignHandOff id={id} set={set} fallback={old} />;
}
