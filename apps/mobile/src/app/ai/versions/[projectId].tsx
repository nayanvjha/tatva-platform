import { useLocalSearchParams } from 'expo-router';
import { RedesignVersions } from '@/components/ai/RedesignVersions';

/** EC-011 versions of a redesign project (spec EC-R-10). */
export default function RedesignVersionsRoute() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  return <RedesignVersions projectId={projectId} />;
}
