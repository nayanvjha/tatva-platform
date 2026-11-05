import { useLocalSearchParams } from 'expo-router';
import { LibraryDesignScreen } from '@/components/studio/LibraryDesignScreen';

/**
 * ST-02 for a library design (TC3.3, D-TC-46): `id` is the studio design; deep link
 * `/studio/library/{id}`. Same screen id as the idea-design detail, another kind.
 */
export default function StudioLibraryDesignRoute() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  return <LibraryDesignScreen id={id} />;
}
