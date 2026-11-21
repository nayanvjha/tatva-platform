import { useLocalSearchParams } from 'expo-router';
import { HomeProjectScreen } from '@/components/plans/HomeProjectScreen';

/** EC-J-06 on the phone: a home project's people and checklist (EC-018, EC-019). */
export default function HomeProjectRoute() {
  const { id = '', name } = useLocalSearchParams<{ id: string; name?: string }>();
  return <HomeProjectScreen id={id} name={name} />;
}
