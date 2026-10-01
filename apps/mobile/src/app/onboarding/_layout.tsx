import { Stack } from 'expo-router';
import { color } from '@/theme';

export default function OnboardingLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        gestureEnabled: false,
        contentStyle: { backgroundColor: color.bgPage },
      }}
    />
  );
}
