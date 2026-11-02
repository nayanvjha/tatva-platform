import { useLocalSearchParams } from 'expo-router';
import { DesignEditorRoute as Editor } from '@/components/design/DesignEditorRoute';

/** DS-04 the room editor. */
export default function DesignEditRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Editor id={String(id)} />;
}
