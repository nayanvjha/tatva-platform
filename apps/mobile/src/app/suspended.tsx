import { Me } from '@tatva/contracts';
import { router } from 'expo-router';
import { Ban, Clock, MessageCircle, Trash2 } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppBar } from '@/components/AppBar';
import { Button } from '@/components/Button';
import { Divider, ListRow, StatusPill } from '@/components/Display';
import { Dialog, useToast } from '@/components/Overlays';
import { INBOX } from '@/components/messaging/copy';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { api, NetworkError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { OFFLINE_REASON, useIsOffline } from '@/lib/connection';
import { formatDay } from '@/lib/dates';
import { supportMailto } from '@/lib/links';
import { color, radius, size, space } from '@/theme';

/**
 * Plain words for `users.suspension_reason_code` (07 suspension subset), completing "Our team has
 * paused your account because of ...". Copy is REVIEW (D-P3-28). A missing or unknown category
 * reads "a review by our team" (global-states, partial data); words such as banned or violation
 * are never used.
 */
const REASON: Record<string, string> = {
  fake_identity: 'concerns about the identity on the account',
  abuse: 'reports of abusive behaviour from other members',
  spam: 'reports of spam from other members',
  copyright_repeat: 'repeated copyright complaints',
  fraud_suspected: 'a suspected fraud',
  verification_revoked: 'the withdrawal of your verification',
};
const NO_CATEGORY = 'a review by our team';

type Load = 'loading' | 'ready' | 'failed';

/**
 * A-17 Suspended account (global-states, prompt 54.3): root bar with the wordmark only, no
 * bottom bar. One danger pill "Suspended", "Your account is on hold", the reason and the date it
 * started, what is paused, "What you can still do" (read messages in the read-only M-01,
 * delete the account), "Think this is a mistake?" with the support contact (a placeholder until MVP-D-046
 * names the channel), and "Log out" behind a dialog. A deletion already scheduled shows a warning
 * banner. The next GET /me that answers active returns the person to their home with a toast.
 */
export default function SuspendedScreen() {
  const { state, setMe, signOut } = useAuth();
  const toast = useToast();
  const offline = useIsOffline();
  const me = state.kind === 'signed_in' ? state.me : null;
  const [load, setLoad] = useState<Load>(me?.suspension ? 'ready' : 'loading');
  const [attempt, setAttempt] = useState(0);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .request('/me', { schema: Me })
      .then((fresh) => {
        if (!active) return;
        setMe(fresh);
        setLoad('ready');
        if (fresh.status === 'active') {
          toast('Your account is active again.');
          router.replace(fresh.active_role ? '/home' : '/account');
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        // Offline keeps the cached text; anything else replaces the reason paragraph.
        setLoad((l) => (err instanceof NetworkError && l === 'ready' ? 'ready' : 'failed'));
      });
    return () => {
      active = false;
    };
  }, [attempt, setMe, toast]);

  const retry = useCallback(() => {
    setLoad('loading');
    setAttempt((a) => a + 1);
  }, []);

  const suspension = me?.suspension ?? null;
  const reason = suspension ? (REASON[suspension.reason_code] ?? NO_CATEGORY) : NO_CATEGORY;
  const isProfessional = me?.roles.includes('professional') ?? false;
  const deletionAt = me?.deletion?.execute_after ?? null;
  const mail = supportMailto('Account on hold');

  async function logOut() {
    setLoggingOut(true);
    await signOut();
    setLoggingOut(false);
    setLogoutOpen(false);
    router.replace('/');
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <AppBar variant="root" />
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.column}>
          <StatusPill tone="danger" icon={Ban} label="Suspended" />
          <Text variant="title1" accessibilityRole="header">
            Your account is on hold
          </Text>
          {deletionAt ? (
            <Banner
              tone="warning"
              icon={Clock}
              title="Deletion scheduled"
              message={`Your account will be deleted on ${formatDay(deletionAt)}.`}
            />
          ) : null}
          {load === 'loading' ? (
            <View style={styles.reasonSkeleton} accessibilityLabel="Loading">
              <View style={[styles.bone, styles.boneFull]} />
              <View style={[styles.bone, styles.boneShort]} />
            </View>
          ) : load === 'failed' ? (
            <View style={styles.failed}>
              <Text variant="body">
                We couldn&apos;t load the details of this hold. Your account is still on hold.
              </Text>
              <Button label="Try again" variant="tertiary" fullWidth={false} onPress={retry} />
            </View>
          ) : (
            <Text variant="body">
              Our team has paused your account because of {reason}.
              {suspension ? ` This started on ${formatDay(suspension.since)}.` : ''}
            </Text>
          )}
          <View style={styles.paused}>
            <Text variant="body">While it is on hold</Text>
            <View accessibilityRole="list" style={styles.bullets}>
              {isProfessional ? <Bullet text="Your public profile is hidden." /> : null}
              <Bullet text="You cannot send messages or enquiries." />
            </View>
          </View>

          <Text variant="title3" accessibilityRole="header" style={styles.section}>
            What you can still do
          </Text>
          <View accessibilityRole="list">
            {me?.active_role ? (
              <>
                <ListRow
                  title={INBOX.readMessages}
                  icon={MessageCircle}
                  onPress={() => router.push('/messages/on-hold')}
                />
                <Divider />
              </>
            ) : null}
            <ListRow
              title="Delete my account"
              icon={Trash2}
              destructive={!offline}
              disabled={offline}
              disabledReason={OFFLINE_REASON}
              onPress={() => router.push('/account/delete')}
            />
            <Divider />
          </View>

          <Text variant="title3" accessibilityRole="header" style={styles.section}>
            Think this is a mistake?
          </Text>
          <Text variant="body">Contact Tatva support and mention the date above.</Text>
          {mail ? (
            <Button
              label="Contact support"
              disabled={offline}
              reason={offline ? OFFLINE_REASON : undefined}
              onPress={() => void Linking.openURL(mail)}
            />
          ) : (
            <Text variant="caption" tone="tertiary">
              [Placeholder: support contact. Channel and review period are pending the founder,
              MVP-D-046.]
            </Text>
          )}
          <View>
            <Button
              label="Log out"
              variant="tertiary"
              fullWidth={false}
              onPress={() => setLogoutOpen(true)}
            />
          </View>
        </View>
      </ScrollView>
      <Dialog
        visible={logoutOpen}
        title="Log out of Tatva?"
        body="Your account stays on hold. You can sign in again at any time."
        confirmLabel="Log out"
        submittingLabel="Logging out"
        submitting={loggingOut}
        onConfirm={() => void logOut()}
        onCancel={() => setLogoutOpen(false)}
      />
    </SafeAreaView>
  );
}

function Bullet({ text }: { text: string }) {
  return (
    <View style={styles.bullet} accessibilityRole="text">
      <View style={styles.dot} />
      <Text variant="body" style={styles.flex}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  flex: { flex: 1 },
  scroll: {
    flexGrow: 1,
    paddingHorizontal: size.gutter,
    paddingTop: space[8],
    paddingBottom: space[48],
  },
  column: {
    width: '100%',
    maxWidth: space[80] * 7,
    alignSelf: 'center',
    gap: space[16],
  },
  section: { paddingTop: space[8] },
  paused: { gap: space[8] },
  bullets: { gap: space[4] },
  bullet: { flexDirection: 'row', gap: space[12], alignItems: 'flex-start' },
  dot: {
    width: space[4] + space[2],
    height: space[4] + space[2],
    borderRadius: radius.ctl,
    backgroundColor: color.textSecondary,
    marginTop: space[8],
    marginLeft: space[8],
  },
  failed: { gap: space[4], alignItems: 'flex-start' },
  reasonSkeleton: { gap: space[12] },
  bone: { height: space[12], borderRadius: radius.xs, backgroundColor: color.bgSunken },
  boneFull: { width: '100%' },
  boneShort: { width: '80%' },
});
