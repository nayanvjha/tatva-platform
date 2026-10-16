import { StyleSheet, View } from 'react-native';
import { space } from '@/theme';
import { Button } from '../Button';
import { Card } from '../Display';
import { FieldMessage } from '../FieldMessage';
import { Text } from '../Text';

/** pro-verification "Active role is homeowner" (copy PROPOSED), shared by P-06 and P-11. */
export const ROLE_SWITCH_COPY = {
  title: 'This is part of your professional space',
  body: 'You are using Tatva as a homeowner. Switch to your professional role to see your verification.',
  action: 'Switch to professional',
  switching: 'Switching',
} as const;

/** The switch card shown instead of the screen while the active role is homeowner. */
export function RoleSwitchCard({
  onSwitch,
  switching,
  error,
}: {
  onSwitch: () => void;
  switching: boolean;
  error: string | null;
}) {
  return (
    <Card style={styles.card}>
      <Text variant="title3" accessibilityRole="header">
        {ROLE_SWITCH_COPY.title}
      </Text>
      <Text variant="small" tone="secondary">
        {ROLE_SWITCH_COPY.body}
      </Text>
      {error ? <FieldMessage message={error} /> : null}
      <View style={styles.start}>
        <Button
          label={ROLE_SWITCH_COPY.action}
          size="md"
          fullWidth={false}
          loading={switching}
          loadingLabel={ROLE_SWITCH_COPY.switching}
          onPress={onSwitch}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: space[8], padding: space[16] },
  start: { alignSelf: 'flex-start', marginTop: space[8] },
});
