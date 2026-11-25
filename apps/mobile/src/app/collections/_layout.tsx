import { Stack } from 'expo-router';

/** G-08: collections screens are pushed screens (not tabs), with their own app bars. */
export default function CollectionsLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
