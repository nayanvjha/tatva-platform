import { Redirect } from 'expo-router';
import { SpineProjectsScreen } from '@/components/projects/SpineScreens';
import { useFeatures } from '@/lib/features';
import { spineOn } from '@/lib/project-spine';

/** G-10 HP-01: the member's home projects (behind `features.project_spine`). */
export default function HomeProjectsRoute() {
  const features = useFeatures();
  if (!spineOn(features)) return <Redirect href="/" />;
  return <SpineProjectsScreen />;
}
