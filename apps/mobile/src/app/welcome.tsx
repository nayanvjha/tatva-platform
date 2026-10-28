import { Redirect, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/Button';
import { ImageHold, ON_IMAGE, ScreenOfflineBanner, SessionCheck } from '@/components/SignInParts';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { useAuth } from '@/lib/auth';
import { openNotice } from '@/lib/links';
import { useScreenOffline } from '@/lib/screen-offline';
import { homeFor, shortDate, signInFlow, useSignInFlow } from '@/lib/sign-in-flow';
import { color, FONT, radius, size, space, typography } from '@/theme';
import { tokens } from '@tatva/tokens';
import hero from '../../assets/welcome-hero.jpg';
import wordmarkInk from '../../assets/wordmark-ink.png';
import wordmarkIvory from '../../assets/wordmark-ivory.png';

const WORDMARK_RATIO = 687 / 180;
const WORDMARK_HEIGHT = space[20];
/** The image gradient runs 104 above the first line of text (sheet x-wel__block). */
const FADE = space[80] + space[24];
const GHOST_BORDER = tokens.color['ember-text2'];

/**
 * A-02 Welcome (prompt 06.1, tatva-sign-in.html): the signed-out entry. The photograph is the
 * screen; the words sit low on the scrim with the image gradient above them. Two safe paths:
 * "Get started" (A-03) and "Browse without signing in" (Discover as a guest). While the stored
 * session is checked it shows the ivory ground and the wordmark only.
 */
export default function WelcomeScreen() {
  const { state } = useAuth();
  const flow = useSignInFlow();
  const offline = useScreenOffline();
  const insets = useSafeAreaInsets();
  const [photoFailed, setPhotoFailed] = useState(false);

  if (state.kind === 'loading') return <SessionCheck />;
  if (state.kind === 'signed_in') return <Redirect href={homeFor(state.me)} />;

  const onPhoto = !photoFailed;
  const ink = onPhoto ? ON_IMAGE : color.textPrimary;
  const ink2 = onPhoto ? ON_IMAGE : color.textSecondary;

  const block = (
    <View style={[styles.block, { paddingBottom: insets.bottom + space[12] }]}>
      {flow.deletionOn ? (
        <Banner
          tone="info"
          title={`Your account is scheduled for deletion on ${shortDate(flow.deletionOn)}`}
          message="To keep it, contact support before that date."
          onDismiss={() => signInFlow.set({ deletionOn: null })}
        />
      ) : null}
      <View style={styles.rule} />
      <Text accessibilityRole="header" style={[styles.head, { color: ink }]}>
        {'Find verified people\nfor your home.'}
      </Text>
      <Text variant="bodyLg" style={{ color: ink2 }}>
        {/* "shop" returns with Shop (A5 to A7); first-open release D6. */}
        See their real work and collect ideas for your home. Our team checks every professional
        before they appear on Tatva.
      </Text>
      <View style={styles.actions}>
        <Button label="Get started" onPress={() => router.push('/sign-in')} />
        {onPhoto ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Browse without signing in"
            onPress={browse}
            style={({ pressed }) => [styles.ghost, pressed && styles.pressed]}
          >
            <Text variant="label" style={{ color: ON_IMAGE }}>
              Browse without signing in
            </Text>
          </Pressable>
        ) : (
          <Button
            label="Browse without signing in"
            variant="secondary"
            size="md"
            onPress={browse}
          />
        )}
        <View style={styles.legal}>
          <Text
            accessibilityRole="link"
            onPress={() => void openNotice('terms')}
            style={[styles.legalLink, { color: ink2 }]}
          >
            Terms
          </Text>
          <Text
            accessibilityRole="link"
            onPress={() => void openNotice('privacy')}
            style={[styles.legalLink, { color: ink2 }]}
          >
            Privacy
          </Text>
        </View>
      </View>
    </View>
  );

  return (
    <View style={[styles.screen, !onPhoto && styles.plain]}>
      <StatusBar style={onPhoto ? 'light' : 'dark'} />
      {onPhoto ? (
        <Image
          source={hero}
          resizeMode="cover"
          accessible={false}
          accessibilityIgnoresInvertColors
          onError={() => setPhotoFailed(true)}
          style={styles.photo}
          testID="welcome-photo"
        />
      ) : null}
      <View style={[styles.top, { paddingTop: insets.top }]}>
        {offline ? (
          <ScreenOfflineBanner message="Browsing and signing in need a connection." />
        ) : null}
        <View style={[styles.mark, !onPhoto && styles.markPlain]}>
          <Image
            source={onPhoto ? wordmarkIvory : wordmarkInk}
            accessibilityLabel="Tatva"
            accessibilityRole="image"
            resizeMode="contain"
            style={styles.wordmark}
          />
        </View>
      </View>
      {onPhoto ? <ImageHold fade={FADE}>{block}</ImageHold> : block}
    </View>
  );
}

function browse() {
  signInFlow.set({ browsing: true });
  router.replace('/');
}

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: 'space-between', backgroundColor: color.surfaceInverse },
  plain: { backgroundColor: color.bgSubtle },
  photo: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  top: { gap: space[16], alignItems: 'flex-start' },
  mark: {
    marginLeft: space[20],
    marginTop: space[8],
    backgroundColor: color.scrim,
    borderRadius: radius.tile,
    paddingVertical: space[12],
    paddingHorizontal: space[16],
  },
  markPlain: { backgroundColor: 'transparent', paddingHorizontal: 0 },
  wordmark: { height: WORDMARK_HEIGHT, width: WORDMARK_HEIGHT * WORDMARK_RATIO },
  block: {
    gap: space[12],
    paddingHorizontal: size.gutter,
    paddingTop: space[8],
    width: '100%',
    maxWidth: size.readingMax,
    alignSelf: 'center',
  },
  rule: { width: space[32], height: size.indicator, backgroundColor: color.actionPrimary },
  head: { ...typography.display, fontFamily: FONT.display },
  actions: { gap: space[12], marginTop: space[12] },
  ghost: {
    minHeight: size.button.md.height,
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: GHOST_BORDER,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: size.button.md.padX,
  },
  pressed: { transform: [{ scale: 0.98 }] },
  legal: { flexDirection: 'row', justifyContent: 'center', gap: space[24], marginTop: space[4] },
  legalLink: { ...typography.caption, textDecorationLine: 'underline' },
});
