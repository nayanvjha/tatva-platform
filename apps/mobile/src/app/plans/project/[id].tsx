import { Redirect, useLocalSearchParams } from 'expo-router';
import { HomeProjectScreen } from '@/components/plans/HomeProjectScreen';
import { useFeatures } from '@/lib/features';
import { spineOn } from '@/lib/project-spine';

/**
 * EC-J-06 on the phone: a home project's people and checklist (EC-018, EC-019). G-10: with the
 * project spine on, the route stays and opens the project overview, whose People section replaces
 * this separate view.
 */
export default function HomeProjectRoute() {
  const { id = '', name } = useLocalSearchParams<{ id: string; name?: string }>();
  const features = useFeatures();
  if (spineOn(features)) return <Redirect href={`/home-projects/${id}` as never} />;
  return <HomeProjectScreen id={id} name={name} />;
}
