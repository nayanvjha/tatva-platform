import { useLocalSearchParams } from 'expo-router';
import { NewDesignProject } from '@/components/design/DesignScreens';

/** DS-02 new room design; `?idea=` starts it from an idea (Adapt to my room). */
export default function NewDesignRoute() {
  const { idea } = useLocalSearchParams<{ idea?: string }>();
  return <NewDesignProject ideaId={typeof idea === 'string' ? idea : undefined} />;
}
