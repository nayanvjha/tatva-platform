import type { RoomType } from '@tatva/contracts';
import { useLocalSearchParams } from 'expo-router';
import { BriefBuilder } from '@/components/ai/BriefBuilder';

/** AI-05 design brief, the questions (TB-3; prompt 66.5). From AI-01, or from AI-03 with the room. */
export default function NewBriefRoute() {
  const { room, analysis, keep } = useLocalSearchParams<{
    room?: string;
    analysis?: string;
    keep?: string;
  }>();
  return (
    <BriefBuilder
      room={room as RoomType | undefined}
      analysisRunId={analysis}
      keep={keep ? keep.split(',').filter(Boolean) : undefined}
    />
  );
}
