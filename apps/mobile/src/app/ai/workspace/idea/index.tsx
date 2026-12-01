import { useLocalSearchParams } from 'expo-router';
import { FeatureGate } from '@/components/NotAvailable';
import { IdeaStartScreen } from '@/components/ai-workspace/IdeaScreens';
import { categoryOf } from '@/components/ai-workspace/idea-model';

/** AI3-07 "Start from an idea" (`?category=furniture|ceiling|wall|exterior`). */
export default function IdeaStartRoute() {
  const { category } = useLocalSearchParams<{ category?: string }>();
  return (
    <FeatureGate ids={['image_generate']}>
      <IdeaStartScreen initial={categoryOf(category)} />
    </FeatureGate>
  );
}
