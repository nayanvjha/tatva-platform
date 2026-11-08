import { useLocalSearchParams } from 'expo-router';
import { ProjectHomeScreen } from '@/components/project-record/ProjectHomeScreen';

/** PR-01 Project home (PR-1): cards, Home rows and the NTF-71 to NTF-76 notices land here. */
export default function RecordHome() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ProjectHomeScreen key={String(id)} id={String(id ?? '')} />;
}
