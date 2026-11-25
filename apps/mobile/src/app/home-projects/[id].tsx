import { Redirect, useLocalSearchParams } from 'expo-router';
import { SpineProjectScreen } from '@/components/projects/SpineScreens';
import { useFeatures } from '@/lib/features';
import { spineOn } from '@/lib/project-spine';

/** G-10 HP-02: one home project, its assets and People (behind `features.project_spine`). */
export default function HomeProjectSpineRoute() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const features = useFeatures();
  if (!spineOn(features)) return <Redirect href="/" />;
  return <SpineProjectScreen id={id} />;
}
