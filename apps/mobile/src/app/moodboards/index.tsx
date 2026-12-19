import { useLocalSearchParams } from 'expo-router';
import { MoodboardListScreen } from '@/components/moodboards/MoodboardListScreen';

/** MB-01: one Moodboards list; `project` scopes "This project", `start=1` opens "New moodboard". */
export default function MoodboardsRoute() {
  const { project, start } = useLocalSearchParams<{ project?: string; start?: string }>();
  return <MoodboardListScreen projectId={project || null} start={start === '1'} />;
}
