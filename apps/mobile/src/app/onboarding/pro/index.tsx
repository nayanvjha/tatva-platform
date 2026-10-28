import { ProfessionalSelf } from '@tatva/contracts';
import { router, useLocalSearchParams } from 'expo-router';
import { Clock } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Divider, ListRow } from '@/components/Display';
import { Stack } from '@/components/Layout';
import { useToast } from '@/components/Overlays';
import { Bone, Bones, RoleCard } from '@/components/pro/parts';
import { ProScreen, StepAction } from '@/components/pro/ProScreen';
import { Banner, useOffline } from '@/components/States';
import { Text } from '@/components/Text';
import { api, ApiError } from '@/lib/api';
import { messageFor } from '@/lib/errors';
import {
  STEP_NAME,
  isNetworkError,
  useProfessionalRole,
  useRequirements,
} from '@/lib/pro-onboarding';
import { routeForStep, useProfessional } from '@/lib/professional';
import { trackProStep } from '@/lib/onboarding-events';
import { color, radius, size, space } from '@/theme';
import heroPhoto from '../../../../assets/pro-intro.jpg';

/**
 * P-01 Professional intro (pro-onboarding sheet): photograph, headline, what verification needs
 * (from the requirements setting), the single time expectation, the saved line and the honesty
 * note; Start and Not now in the sticky bar. Returning professionals see "Continue your profile"
 * and where they stopped. `?added=1` when the role was just added from the role switch sheet.
 */
export default function ProfessionalIntro() {
  const { added } = useLocalSearchParams<{ added?: string }>();
  const toast = useToast();
  const offline = useOffline();
  const role = useProfessionalRole();
  const { pro, loading, errorCode, reload } = useProfessional();
  const requirements = useRequirements();
  const [photoFailed, setPhotoFailed] = useState(false);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (added === '1') toast('Professional profile added.');
    // Once, when the screen opens from the role switch sheet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const returning = !!pro;
  const stoppedAt = pro?.onboarding_step ? STEP_NAME[pro.onboarding_step] : undefined;
  const mismatch = role.mismatch || errorCode === 'ROLE_REQUIRED';
  const busy = loading || requirements.rows === null;

  /** Start re-reads the profile so the flow resumes where it really stands (another device). */
  async function start() {
    setStarting(true);
    try {
      let current: ProfessionalSelf | null = null;
      try {
        current = await api.request('/professionals/me', { schema: ProfessionalSelf });
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 404)) throw err;
      }
      trackProStep('intro');
      router.push(current ? routeForStep(current.onboarding_step) : '/onboarding/pro/category');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ROLE_REQUIRED') role.markRefused();
      else if (isNetworkError(err))
        toast("We couldn't reach Tatva. Check your connection and tap Start again.");
      else toast(messageFor(err));
    } finally {
      setStarting(false);
    }
  }

  if (mismatch) {
    return (
      <ProScreen wordmarkTitle>
        <RoleCard
          switching={role.switching}
          error={role.error}
          onSwitch={() => void role.switchToProfessional().then((ok) => ok && reload())}
        />
      </ProScreen>
    );
  }

  const label = returning ? 'Continue' : 'Start';
  const reason = busy
    ? 'Loading your account'
    : offline
      ? 'Connect to the internet to start. Nothing is lost.'
      : null;
  return (
    <ProScreen
      wordmarkTitle
      footer={
        <StepAction
          label={label}
          loading={starting}
          loadingLabel="Starting"
          disabled={busy || offline}
          reason={reason}
          onPress={() => void start()}
        >
          <Button
            label="Not now"
            variant="tertiary"
            size="md"
            disabled={starting}
            onPress={() => router.replace('/home')}
          />
        </StepAction>
      }
    >
      {photoFailed || busy ? (
        <View style={[styles.hero, styles.heroEmpty]} />
      ) : (
        <Image
          source={heroPhoto}
          accessibilityIgnoresInvertColors
          accessible={false}
          onError={() => setPhotoFailed(true)}
          style={styles.hero}
          resizeMode="cover"
        />
      )}
      {busy ? (
        <Bones label="Loading">
          <Bone width="85%" height={space[24] + space[2]} />
          <Bone width="55%" height={space[24] + space[2]} />
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={styles.skRow}>
              <Bone width={size.iconMd} height={size.iconMd} />
              <Bone width="70%" height={space[12] + space[2]} />
            </View>
          ))}
        </Bones>
      ) : (
        <>
          <Stack gap={8}>
            <Text variant="title1" accessibilityRole="header">
              {returning ? 'Continue your profile' : 'Set up your professional profile'}
            </Text>
            {returning && stoppedAt ? (
              <Text variant="body">You stopped at: {stoppedAt}.</Text>
            ) : null}
            <Text variant="body" tone="secondary">
              Homeowners in Gurugram find verified professionals through their real work. To get
              verified you will need:
            </Text>
          </Stack>
          <View accessibilityRole="list">
            {(requirements.rows ?? []).map((r, i) => (
              <View key={r.label}>
                {i > 0 ? <Divider /> : null}
                <ListRow icon={r.icon} title={r.label} />
              </View>
            ))}
          </View>
          {requirements.failed ? (
            <Banner
              tone="neutral"
              title="We'll confirm the exact document list before you submit."
            />
          ) : null}
          <Stack gap={8}>
            <View style={styles.line}>
              <View style={styles.lineIcon}>
                <Clock
                  size={size.iconSm}
                  strokeWidth={size.iconStroke}
                  color={color.textSecondary}
                />
              </View>
              <Text variant="small" tone="secondary" style={styles.flex}>
                We usually review within 24 hours.
              </Text>
            </View>
            <Text variant="small" tone="secondary">
              Your progress is saved at every step.
            </Text>
            <Text variant="caption" tone="tertiary">
              Tatva&apos;s team checks your documents by hand. Verification is not a guarantee of
              work quality.
            </Text>
          </Stack>
        </>
      )}
    </ProScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  hero: {
    width: '100%',
    aspectRatio: 4 / 3,
    borderRadius: radius.img,
    backgroundColor: color.bgSunken,
    marginBottom: space[8],
  },
  heroEmpty: { backgroundColor: color.bgSunken },
  skRow: { flexDirection: 'row', alignItems: 'center', gap: space[16], minHeight: size.row },
  line: { flexDirection: 'row', gap: space[8], alignItems: 'flex-start' },
  lineIcon: { paddingTop: space[4] },
});
