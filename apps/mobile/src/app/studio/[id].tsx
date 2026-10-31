import { useLocalSearchParams } from 'expo-router';
import { StudioDesignScreen } from '@/components/studio/StudioDesignScreen';

/** ST-02 Design detail (28-DESIGN-STUDIO Phase 1): `id` is the studio design; deep link `/studio/{id}`. */
export default function StudioDesignRoute() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  return <StudioDesignScreen id={id} />;
}
