import { router } from 'expo-router';
import { UserRound } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { useAppStatus } from '@/lib/app-status';
import { useAuth } from '@/lib/auth';
import { color, radius, size, space } from '@/theme';

/**
 * Signed out: the sign-in entry (A-03). Signed in: the start of A-09 Account (name, role and
 * settings arrive in the next slice), with sign out.
 */
export default function AccountScreen() {
  const { state: auth, signOut } = useAuth();
  const { state } = useAppStatus();
  const connection =
    state.kind === 'ready'
      ? `Connected to Tatva. Server time ${new Date(state.status.server_time).toLocaleTimeString(
          'en-IN',
          {
            timeZone: 'Asia/Kolkata',
            hour: 'numeric',
            minute: '2-digit',
          },
        )} IST.`
      : state.kind === 'loading'
        ? 'Checking the connection to Tatva.'
        : 'Tatva cannot be reached right now.';

  if (auth.kind === 'signed_in') {
    const me = auth.me;
    return (
      <Screen title="Account">
        <View style={styles.card}>
          <Text variant="eyebrow" tone="tertiary">
            Signed in
          </Text>
          <Text variant="title3">{me.name ?? 'Your account'}</Text>
          <Text variant="small" tone="secondary">
            Mobile number ending {me.phone_last2}
          </Text>
        </View>
        <Text variant="small" tone="secondary">
          Your name and whether you are a homeowner or a professional are asked next. That step is
          part of the next build.
        </Text>
        <Button label="Sign out" variant="secondary" onPress={() => void signOut()} />
      </Screen>
    );
  }

  return (
    <Screen title="Sign in">
      <EmptyState
        icon={UserRound}
        title="Sign in with your phone number"
        body="A one-time code by SMS is all it takes. Browsing never needs an account."
        action={
          <Button
            label="Continue with phone"
            onPress={() => router.push('/sign-in')}
            disabled={auth.kind === 'loading'}
          />
        }
      />
      {__DEV__ ? (
        <Button
          label="Component kit (development only)"
          variant="tertiary"
          size="md"
          onPress={() => router.push('/dev/kit')}
        />
      ) : null}
      <View style={styles.status} accessibilityRole="text">
        <View style={[styles.dot, state.kind === 'ready' ? styles.dotOk : styles.dotIdle]} />
        <Text variant="small" tone="secondary" style={styles.statusText}>
          {connection}
        </Text>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: space[4],
    padding: space[16],
    borderRadius: radius.tile,
    backgroundColor: color.surfaceCard,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    padding: space[12],
    borderRadius: radius.tile,
    backgroundColor: color.bgSubtle,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  statusText: { flex: 1 },
  dot: { width: space[8], height: space[8], borderRadius: radius.ctl },
  dotOk: { backgroundColor: color.infoText },
  dotIdle: { backgroundColor: color.textDisabled },
});
