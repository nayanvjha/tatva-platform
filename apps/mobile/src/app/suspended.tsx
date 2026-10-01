import { Me } from '@tatva/contracts';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { useToast } from '@/components/Overlays';
import { Banner } from '@/components/States';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { messageFor } from '@/lib/errors';
import { space } from '@/theme';

/** Plain words for `users.suspension_reason_code` (07 suspension subset). Copy is REVIEW (D-P3-28). */
const REASON: Record<string, string> = {
  fake_identity: 'concerns about the identity on the account',
  abuse: 'reports of abusive behaviour from other members',
  spam: 'reports of spam from other members',
  copyright_repeat: 'repeated copyright complaints',
  fraud_suspected: 'a suspected fraud',
  verification_revoked: 'the withdrawal of your verification',
  other: 'a breach of our terms of use',
};

/** Appeal goes to the support address once it exists (A-14; D-P3-27). */
const SUPPORT_EMAIL = process.env.EXPO_PUBLIC_SUPPORT_EMAIL;

/**
 * A-17 Account on hold (04 A-17): what happened, what still works, how to appeal. The next
 * GET /me that answers active returns the person to their home.
 */
export default function SuspendedScreen() {
  const { state, setMe, signOut } = useAuth();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const me = state.kind === 'signed_in' ? state.me : null;

  useEffect(() => {
    let active = true;
    api
      .request('/me', { schema: Me })
      .then((fresh) => {
        if (!active) return;
        setMe(fresh);
        if (fresh.status === 'active') {
          toast('Your account is active again.');
          router.replace(fresh.active_role ? '/home' : '/account');
        }
      })
      .catch((err: unknown) => active && setError(messageFor(err)));
    return () => {
      active = false;
    };
  }, [setMe, toast]);

  const reason = me?.suspension ? (REASON[me.suspension.reason_code] ?? REASON.other) : null;
  const isProfessional = me?.roles.includes('professional') ?? false;

  return (
    <TaskScreen
      title="Your account is on hold"
      canGoBack={false}
      footer={
        <View style={styles.actions}>
          {SUPPORT_EMAIL ? (
            <Button
              label="Contact support to appeal"
              onPress={() =>
                void Linking.openURL(
                  `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Appeal: account on hold')}`,
                )
              }
            />
          ) : null}
          <Button
            label="Delete my account"
            variant="secondary"
            onPress={() => router.push('/account/delete')}
          />
          <Button
            label="Sign out"
            variant="tertiary"
            onPress={() => void signOut().then(() => router.replace('/'))}
          />
        </View>
      }
    >
      <Text variant="body">
        {reason
          ? `Our team has paused your account because of ${reason}. While it's on hold:`
          : "Our team has paused your account. While it's on hold:"}
      </Text>
      <View style={styles.list}>
        <Text variant="body">You can delete your account.</Text>
        <Text variant="body">
          You can&apos;t send messages, start enquiries or book consultations.
        </Text>
        {isProfessional ? (
          <Text variant="body">Your profile and portfolio are hidden from homeowners.</Text>
        ) : null}
      </View>
      {SUPPORT_EMAIL ? (
        <Text variant="body">
          If you think this is a mistake, tell us. A person on our team will review your appeal.
        </Text>
      ) : null}
      {error ? (
        <Banner tone="danger" title="We couldn't load your account status." message={error} />
      ) : null}
    </TaskScreen>
  );
}

const styles = StyleSheet.create({
  list: { gap: space[12] },
  actions: { gap: space[8] },
});
