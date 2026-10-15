import { tokens } from '@tatva/tokens';
import { Check, WifiOff } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import {
  Image,
  Pressable,
  StyleSheet,
  View,
  type ImageSourcePropType,
  type TextStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { color, FONT, radius, size, space, typography } from '@/theme';
import { Banner } from './States';
import { Text } from './Text';
import wordmarkInk from '../../assets/wordmark-ink.png';

/**
 * Local parts of the sign-in sheet (tatva-sign-in.html, "Local parts"): the countdown button
 * (x-btn-wait), inline links (x-link), the session check (A-02 loading), the per-screen offline
 * banner and the A-06 photographic role panel (x-role). Colours on photographs come from the
 * token file (ember text, the image gradient), never raw values.
 */

/** Text over a photograph: the ember text token, as the sheet draws it. */
export const ON_IMAGE = tokens.color['ember-text'];
/** The image gradient token (0.72 at the bottom to transparent). */
export const IMAGE_GRADIENT = tokens.semantic.overlay.image;

const WORDMARK_RATIO = 687 / 180;

/** The sheet's OfflineBanner with the screen's own line ("Signing in needs a connection."). */
export function ScreenOfflineBanner({ message }: { message: string }) {
  return <Banner global tone="neutral" icon={WifiOff} title="You're offline" message={message} />;
}

/** x-link: bronze, weight 500, underlined. Nest inside a Text for an inline link. */
export function TextLink({
  label,
  onPress,
  style,
}: {
  label: string;
  onPress: () => void;
  style?: TextStyle;
}) {
  return (
    <Text accessibilityRole="link" onPress={onPress} style={[styles.link, style]}>
      {label}
    </Text>
  );
}

/**
 * x-btn-wait: a waiting primary whose countdown must stay readable ("Send code in 12:40"),
 * soft bronze with secondary ink. It is not pressable; it becomes the real button at zero.
 */
export function CountdownButton({ label }: { label: string }) {
  return (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: true }}
      style={styles.wait}
    >
      <Text style={[styles.waitText]}>{label}</Text>
    </View>
  );
}

/** A-02 / Loading, session check: ivory ground and the ink wordmark only. No buttons, no spinner. */
export function SessionCheck() {
  return (
    <SafeAreaView style={styles.check} accessibilityLabel="Checking your session">
      <Image
        source={wordmarkInk}
        accessibilityLabel="Tatva"
        accessibilityRole="image"
        resizeMode="contain"
        style={styles.checkMark}
      />
    </SafeAreaView>
  );
}

/**
 * x-role: one A-06 role as a photographic radio panel. The photograph is decorative; the title
 * and line sit over it on the image gradient. Selected: 2 pt bronze border drawn inside and a
 * filled check circle 24 top right. When the photograph fails the panel turns to the subtle
 * ground with ink type, so the labels still carry the meaning.
 */
export function RolePanel({
  title,
  line,
  image,
  selected,
  onSelect,
  disabled = false,
  imageFailed = false,
  onImageError,
}: {
  title: string;
  line: string;
  image: ImageSourcePropType;
  selected: boolean;
  onSelect: () => void;
  disabled?: boolean;
  imageFailed?: boolean;
  onImageError?: () => void;
}) {
  const [pressed, setPressed] = useState(false);
  const ink = imageFailed ? color.textPrimary : ON_IMAGE;
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={`${title}. ${line}`}
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onSelect}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={[
        styles.role,
        imageFailed && styles.roleFailed,
        pressed && !disabled && styles.rolePressed,
      ]}
    >
      {imageFailed ? null : (
        <Image
          source={image}
          resizeMode="cover"
          accessible={false}
          accessibilityIgnoresInvertColors
          onError={onImageError}
          style={StyleSheet.absoluteFill}
          testID="role-photo"
        />
      )}
      <View
        pointerEvents="none"
        style={[styles.roleEdge, selected && styles.roleEdgeOn]}
        testID={selected ? 'role-selected-edge' : undefined}
      />
      <View style={[styles.mark, selected && styles.markOn]}>
        {selected ? <Check size={size.iconSm} strokeWidth={2} color={color.textOnAction} /> : null}
      </View>
      <View style={[styles.roleCopy, !imageFailed && styles.roleCopyOnImage]}>
        <Text variant="title2" style={{ color: ink }}>
          {title}
        </Text>
        <Text variant="small" style={{ color: imageFailed ? color.textSecondary : ink }}>
          {line}
        </Text>
      </View>
    </Pressable>
  );
}

/** A row of content over the welcome photograph: the fade above, the scrim hold behind. */
export function ImageHold({ children, fade }: { children: ReactNode; fade: number }) {
  return (
    <View>
      <View
        pointerEvents="none"
        style={[styles.fade, { height: fade, experimental_backgroundImage: IMAGE_GRADIENT }]}
      />
      <View style={styles.hold}>
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { experimental_backgroundImage: IMAGE_GRADIENT }]}
        />
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  link: {
    fontFamily: FONT.textMedium,
    color: color.textLink,
    textDecorationLine: 'underline',
    textDecorationColor: color.borderDefault,
  },
  wait: {
    minHeight: size.button.lg.height,
    borderRadius: radius.ctl,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: size.button.lg.padX,
    backgroundColor: color.surfaceSelected,
  },
  waitText: {
    ...typography.label,
    fontSize: typography.bodyLg.fontSize,
    color: color.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  check: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.bgPage,
  },
  checkMark: { height: space[32], width: space[32] * WORDMARK_RATIO },
  role: {
    flex: 1,
    minHeight: space[80] + space[56],
    borderRadius: radius.card,
    overflow: 'hidden',
    justifyContent: 'flex-end',
    backgroundColor: color.bgSunken,
  },
  roleFailed: { backgroundColor: color.bgSubtle },
  rolePressed: { transform: [{ scale: 0.98 }] },
  roleEdge: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: radius.card,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  roleEdgeOn: { borderWidth: size.indicator, borderColor: color.borderSelected },
  mark: {
    position: 'absolute',
    top: space[12],
    right: space[12],
    width: size.iconLg,
    height: size.iconLg,
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceRaised,
    borderWidth: size.hairline,
    borderColor: color.borderControl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markOn: { backgroundColor: color.actionPrimary, borderColor: color.actionPrimary },
  roleCopy: {
    gap: space[2],
    paddingTop: space[48],
    paddingHorizontal: space[16],
    paddingBottom: space[16],
  },
  roleCopyOnImage: { experimental_backgroundImage: IMAGE_GRADIENT },
  fade: { width: '100%' },
  hold: { backgroundColor: color.scrim },
});
