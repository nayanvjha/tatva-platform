import { useLocalSearchParams } from 'expo-router';
import { IdeaScreen } from '@/components/ideas/IdeaScreen';

/** C-02 Idea detail (MB-4): `id` is the photo (`portfolio_images.id`); deep link `/ideas/{id}`. */
export default function IdeaRoute() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  return <IdeaScreen id={id} />;
}
