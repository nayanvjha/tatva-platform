import { useLocalSearchParams } from 'expo-router';
import { IdeaScreen } from '@/components/ideas/IdeaScreen';

/**
 * C-02 Idea detail (MB-4): `id` is the photo (`portfolio_images.id`); deep link `/ideas/{id}`.
 * `depth` counts nested ideas opened from related ideas (a small integer, never text).
 */
export default function IdeaRoute() {
  const { id = '', depth } = useLocalSearchParams<{ id: string; depth?: string }>();
  return <IdeaScreen id={id} depth={depthOf(depth)} />;
}

function depthOf(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 99 ? n : 1;
}
