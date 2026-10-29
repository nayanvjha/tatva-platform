import { useLocalSearchParams } from 'expo-router';
import { DesignProjectScreen } from '@/components/design/DesignScreens';

/** DS-03 one room design. */
export default function DesignProjectRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <DesignProjectScreen id={String(id)} />;
}
