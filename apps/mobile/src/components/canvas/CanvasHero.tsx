import { router } from 'expo-router';
import { Plus } from 'lucide-react-native';
import { Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import { AiCanvasHero } from '@/components/ai/AiCanvasHero';
import { Button } from '@/components/Button';
import { Text } from '@/components/Text';
import { IDEAS } from '@/components/ideas/copy';
import { useAuth } from '@/lib/auth';
import { useAppFlags } from '@/lib/boards';
import { signInFlow } from '@/lib/sign-in-flow';
import { color, radius, size, space } from '@/theme';
import archPhoto from '../../../assets/canvas/arch.jpg';

/** The arch at 390 is 132 by 176; from the narrow width down it is 112 by 150 (sheet C-01). */
const ARCH = { regular: { width: 132, height: 176 }, narrow: { width: 112, height: 150 } };
/** Under this width the two pills stack full width below the hero (C-01 Narrow, 360). */
const NARROW_MAX = 375;

/**
 * C-01 editorial hero (tatva-canvas `hero()`): eyebrow "Ideas from real homes", the Spectral
 * display "Canvas", the one-line promise and the arch photograph flush with the end edge, then
 * "Design with AI" (filled, only while `features.ai` is on) and "Create a board" (secondary,
 * only while `features.boards` is on, opens B-03; a guest is asked to sign in first with "Sign in
 * to make a board" and comes back to Canvas, A2 T-G01). Under 375 wide the arch shrinks and the
 * actions stack below. Offline both actions are disabled with one reason under them. The 1 pt
 * rule closes the hero. The photo is bundled Tatva placeholder art, never a professional's work.
 */
export function CanvasHero({ offline = false }: { offline?: boolean }) {
  const flags = useAppFlags();
  const { state: auth } = useAuth();
  const { width } = useWindowDimensions();
  const narrow = width < NARROW_MAX;
  const arch = narrow ? ARCH.narrow : ARCH.regular;
  const hasActions = flags.ai || flags.boards;
  const createBoard = () => {
    if (auth.kind !== 'signed_in') {
      signInFlow.startGated(IDEAS.createBoardGuest, '/canvas');
      router.push('/sign-in');
      return;
    }
    router.push('/boards/new');
  };
  const actions = hasActions ? (
    <View style={[styles.actions, narrow && styles.actionsBelow]} testID="canvas-hero-actions">
      <AiCanvasHero size="md" disabled={offline} />
      {flags.boards ? (
        <Button
          label={IDEAS.createBoard}
          variant="secondary"
          size="md"
          icon={Plus}
          disabled={offline}
          onPress={createBoard}
        />
      ) : null}
      {offline ? (
        <Text variant="caption" tone="tertiary">
          {IDEAS.heroOffline}
        </Text>
      ) : null}
    </View>
  ) : null;
  return (
    <View testID="canvas-hero">
      <View style={styles.hero}>
        <View style={styles.text}>
          <Text variant="eyebrow" tone="secondary">
            {IDEAS.heroEyebrow}
          </Text>
          <Text variant="display" accessibilityRole="header" style={styles.display}>
            {IDEAS.heroTitle}
          </Text>
          <Text variant="body" tone="secondary" style={styles.body}>
            {IDEAS.heroBody}
          </Text>
          {narrow ? null : actions}
        </View>
        {/* A bundled image carries its pixel size as a default size: width and height are set. */}
        <Image
          source={archPhoto}
          resizeMode="cover"
          style={[styles.arch, arch]}
          accessible={false}
          accessibilityIgnoresInvertColors
          testID="canvas-hero-arch"
        />
      </View>
      {narrow ? actions : null}
      <View style={styles.rule} accessibilityElementsHidden importantForAccessibility="no" />
    </View>
  );
}

const styles = StyleSheet.create({
  hero: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space[12],
    paddingLeft: size.gutter,
    paddingTop: space[8],
  },
  text: { flex: 1, minWidth: 0 },
  display: { marginTop: space[4] },
  body: { marginTop: space[8] },
  actions: { gap: space[8], marginTop: space[16] },
  actionsBelow: { paddingHorizontal: size.gutter, marginTop: space[16] },
  // The arch sits flush with the end edge (no end padding), 16 on every corner as drawn.
  arch: { borderRadius: radius.img, backgroundColor: color.bgSunken },
  rule: { height: size.hairline, backgroundColor: color.borderSubtle, marginTop: space[24] },
});
