import { Me, RoleAddResult } from '@tatva/contracts';
import { router } from 'expo-router';
import {
  ArrowLeftRight,
  Briefcase,
  LogOut,
  MapPin,
  Plus,
  ShieldCheck,
  Trash2,
  UserRound,
} from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Radio } from '@/components/Choice';
import { Card, Divider, ListRow } from '@/components/Display';
import { EmptyState } from '@/components/EmptyState';
import { BottomSheet, useToast } from '@/components/Overlays';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { api } from '@/lib/api';
import { useAppStatus } from '@/lib/app-status';
import { useAuth } from '@/lib/auth';
import { messageFor } from '@/lib/errors';
import { color, radius, size, space } from '@/theme';

type Role = 'homeowner' | 'professional';
const LABEL: Record<Role, string> = { homeowner: 'Homeowner', professional: 'Professional' };

/**
 * Signed out: the sign-in entry. Signed in: A-09 Account (first part): who you are, role switch
 * (A-07) for dual-role accounts, adding the other role, delete account (A-20) and sign out.
 */
export default function AccountScreen() {
  const { state: auth, signOut, signIn, setMe } = useAuth();
  const { state } = useAppStatus();
  const toast = useToast();
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (auth.kind !== 'signed_in') {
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
          <Text variant="small" tone="secondary" style={styles.flex}>
            {connection}
          </Text>
        </View>
      </Screen>
    );
  }

  const me = auth.me;
  const other: Role | null = me.active_role
    ? me.active_role === 'homeowner'
      ? 'professional'
      : 'homeowner'
    : null;
  const holdsOther = other !== null && me.roles.includes(other);

  async function switchTo(role: Role) {
    setBusy(true);
    setError(null);
    try {
      setMe(await api.request('/me/active-role', { method: 'PATCH', body: { role }, schema: Me }));
      setSheet(false);
      toast(`Switched to ${LABEL[role].toLowerCase()}`);
      router.replace('/home');
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  async function addOther() {
    if (!other) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.request('/me/roles', {
        method: 'PATCH',
        body: { add: other },
        schema: RoleAddResult,
      });
      await signIn(result.session.token, result.user);
      toast(`${LABEL[other]} role added`);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen title="Account">
      <Card>
        <Text variant="eyebrow" tone="tertiary">
          {me.active_role ? LABEL[me.active_role] : 'Signed in'}
        </Text>
        <Text variant="title3">{me.name ?? 'Your account'}</Text>
        <Text variant="small" tone="secondary">
          Mobile number ending {me.phone_last2}
        </Text>
      </Card>
      <View>
        {holdsOther ? (
          <ListRow
            title="Switch role"
            supporting={`You are using Tatva as a ${LABEL[me.active_role!].toLowerCase()}`}
            icon={ArrowLeftRight}
            onPress={() => setSheet(true)}
          />
        ) : other ? (
          <ListRow
            title={`Also join as a ${LABEL[other].toLowerCase()}`}
            icon={Plus}
            onPress={() => void addOther()}
            disabled={busy}
          />
        ) : (
          <ListRow
            title="Finish setting up"
            supporting="Your name and role"
            icon={UserRound}
            onPress={() =>
              router.push(me.onboarding.name_done ? '/onboarding/role' : '/onboarding/name')
            }
          />
        )}
        <Divider inset />
        {me.active_role === 'homeowner' ? (
          <>
            <ListRow
              title="Your area"
              supporting="Where your home is in Gurugram"
              icon={MapPin}
              onPress={() => router.push('/onboarding/homeowner/place?mode=edit')}
            />
            <Divider inset />
          </>
        ) : null}
        {me.active_role === 'professional' && me.professional ? (
          <>
            <ListRow
              title="Edit profile"
              supporting="Your professional details"
              icon={Briefcase}
              onPress={() => router.push('/pro/profile')}
            />
            <Divider inset />
          </>
        ) : null}
        <ListRow
          title="Privacy and consent"
          supporting="What you agreed to, and withdrawing it"
          icon={ShieldCheck}
          onPress={() => router.push('/account/privacy')}
        />
        <Divider inset />
        <ListRow title="Sign out" icon={LogOut} onPress={() => void signOut()} />
        <Divider inset />
        <ListRow
          title="Delete account"
          icon={Trash2}
          destructive
          onPress={() => router.push('/account/delete')}
        />
      </View>
      {error && !sheet ? (
        <Text variant="small" tone="danger" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      {__DEV__ ? (
        <Button
          label="Component kit (development only)"
          variant="tertiary"
          size="md"
          onPress={() => router.push('/dev/kit')}
        />
      ) : null}

      <BottomSheet
        visible={sheet}
        onClose={() => setSheet(false)}
        title="Use Tatva as"
        dismissible={!busy}
      >
        <View accessibilityRole="radiogroup">
          {me.roles.map((role) => (
            <Radio
              key={role}
              label={LABEL[role]}
              selected={me.active_role === role}
              onSelect={() => void switchTo(role)}
              disabled={busy}
            />
          ))}
        </View>
        {error ? (
          <Text variant="small" tone="danger" accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
      </BottomSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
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
  dot: { width: space[8], height: space[8], borderRadius: radius.ctl },
  dotOk: { backgroundColor: color.infoText },
  dotIdle: { backgroundColor: color.textDisabled },
});
