import { router } from 'expo-router';
import { Camera, FileCheck, IdCard, Users } from 'lucide-react-native';
import { View } from 'react-native';
import { Button } from '@/components/Button';
import { ListRow } from '@/components/Display';
import { Stack } from '@/components/Layout';
import { Skeleton } from '@/components/States';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { routeForStep, useProfessional } from '@/lib/professional';

/** P-01 Professional intro (04 P-01): what verification needs, before the professional starts. */
export default function ProfessionalIntro() {
  const { pro, loading } = useProfessional();
  const returning = pro != null;
  return (
    <TaskScreen
      title="Set up your professional profile"
      lede="Homeowners in Gurugram find verified professionals through their real work. To get verified you will need:"
      footer={
        <Stack gap={8}>
          <Button
            label={returning ? 'Continue' : 'Start'}
            disabled={loading}
            onPress={() =>
              router.push(
                returning ? routeForStep(pro.onboarding_step) : '/onboarding/pro/category',
              )
            }
          />
          <Button label="Not now" variant="tertiary" onPress={() => router.replace('/home')} />
        </Stack>
      }
    >
      {loading ? (
        <Skeleton lines={4} />
      ) : (
        <View>
          <ListRow title="A government photo ID" icon={IdCard} />
          <ListRow
            title="Business proof: GST, trade licence or Udyam registration"
            icon={FileCheck}
          />
          <ListRow title="Two references who have worked with you" icon={Users} />
          <ListRow title="At least 3 photos of your work" icon={Camera} />
        </View>
      )}
      <Text variant="small" tone="secondary">
        Your progress is saved at every step.
      </Text>
    </TaskScreen>
  );
}
