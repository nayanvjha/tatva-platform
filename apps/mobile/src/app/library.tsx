import { Redirect } from 'expo-router';
import { SpineLibraryScreen } from '@/components/projects/SpineScreens';
import { useFeatures } from '@/lib/features';
import { spineOn } from '@/lib/project-spine';

/** G-10 HP-03: everything across the member's projects (behind `features.project_spine`). */
export default function LibraryRoute() {
  const features = useFeatures();
  if (!spineOn(features)) return <Redirect href="/" />;
  return <SpineLibraryScreen />;
}
