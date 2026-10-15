import { Redirect, useLocalSearchParams } from 'expo-router';

/** The old H-04 path: H-04 is now the `/locality` sheet over Home or Account. */
export default function PlaceRedirect() {
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  return <Redirect href={mode === 'edit' ? '/locality?mode=edit' : '/locality'} />;
}
