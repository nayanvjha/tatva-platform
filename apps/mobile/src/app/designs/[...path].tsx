import { useLocalSearchParams } from 'expo-router';
import { CollectionsGate } from '@/components/collections/CollectionsGate';
import { DesignScreen } from '@/components/collections/DesignScreen';

/**
 * G-08 COL-05: a design detail; deep links `tatva://designs/{id}` and `tatva://designs/{id}/{slug}`
 * (the web's address), so a shared web link names the same screen.
 */
export default function DesignRoute() {
  const { path } = useLocalSearchParams<{ path: string | string[] }>();
  const id = (Array.isArray(path) ? path[0] : path) ?? '';
  return (
    <CollectionsGate title="">
      <DesignScreen id={id} />
    </CollectionsGate>
  );
}
