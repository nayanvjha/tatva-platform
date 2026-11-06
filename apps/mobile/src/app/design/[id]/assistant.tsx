import { useLocalSearchParams } from 'expo-router';
import { AssistantScreen } from '@/components/design/assistant/AssistantScreen';

/** DS-06 the design assistant, "Talk it through" from the editor (TB-9, D-TB-82). */
export default function DesignAssistantRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <AssistantScreen id={String(id)} />;
}
