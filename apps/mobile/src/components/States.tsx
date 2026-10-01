import NetInfo from '@react-native-community/netinfo';
import {
  CircleAlert,
  CircleCheck,
  Info,
  TriangleAlert,
  WifiOff,
  type LucideIcon,
} from 'lucide-react-native';
import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View, type DimensionValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, elevation, radius, size, space, toneColor, type Tone } from '@/theme';
import { Button } from './Button';
import { StatusScreen } from './StatusScreen';
import { Text } from './Text';

const elevationLift = elevation.lift;

const TONE_ICON: Record<Tone, LucideIcon> = {
  success: CircleCheck,
  warning: TriangleAlert,
  danger: CircleAlert,
  info: Info,
  neutral: Info,
};

/**
 * Banner (06 §12.31): status-tone panel with icon, title, message and an optional action.
 * `role` is status for information that appears on its own; alert only for the user's own action.
 */
export function Banner({
  tone,
  title,
  message,
  action,
  icon,
  global = false,
  urgent = false,
}: {
  tone: Tone;
  title: string;
  message?: string;
  action?: ReactNode;
  icon?: LucideIcon;
  global?: boolean;
  urgent?: boolean;
}) {
  const c = toneColor[tone];
  const Icon = icon ?? TONE_ICON[tone];
  return (
    <View
      accessibilityRole={urgent ? 'alert' : 'summary'}
      accessibilityLiveRegion={urgent ? 'assertive' : 'polite'}
      style={[styles.banner, { backgroundColor: c.bg }, global && styles.bannerGlobal]}
    >
      <Icon size={size.iconMd} strokeWidth={size.iconStroke} absoluteStrokeWidth color={c.text} />
      <View style={styles.bannerText}>
        <Text variant="label">{title}</Text>
        {message ? (
          <Text variant="small" tone="secondary">
            {message}
          </Text>
        ) : null}
        {action}
      </View>
    </View>
  );
}

/**
 * Skeleton (06 §12.35): static blocks shaped like the content, shown only if loading takes longer
 * than 300 ms so fast loads never flash. The container is busy; blocks are hidden from readers.
 */
export function Skeleton({
  lines = 3,
  avatar = false,
  block,
}: {
  lines?: number;
  avatar?: boolean;
  block?: number;
}) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShown(true), 300);
    return () => clearTimeout(t);
  }, []);
  return (
    <View accessibilityLabel="Loading" accessibilityState={{ busy: true }} style={styles.skeleton}>
      {shown ? (
        <View
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          style={styles.skeleton}
        >
          {block ? (
            <View style={[styles.bone, { height: block, borderRadius: radius.img }]} />
          ) : null}
          <View style={styles.skeletonRow}>
            {avatar ? (
              <View
                style={[
                  styles.bone,
                  { width: size.avatar.md, height: size.avatar.md, borderRadius: radius.ctl },
                ]}
              />
            ) : null}
            <View style={styles.flex}>
              {Array.from({ length: lines }, (_, i) => (
                <View
                  key={i}
                  style={[
                    styles.bone,
                    styles.line,
                    { width: (i === lines - 1 ? '60%' : '100%') as DimensionValue },
                  ]}
                />
              ))}
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );
}

/**
 * ErrorState (06 §12.37): what failed, what to do, Try again, and the API code for support.
 * Variants: region (inside a list or card), page, not-available (404 and hidden objects).
 */
export function ErrorState({
  title,
  message,
  code,
  onRetry,
  variant = 'region',
  action,
}: {
  title: string;
  message: string;
  code?: string;
  onRetry?: () => void;
  variant?: 'region' | 'page' | 'not-available';
  action?: ReactNode;
}) {
  return (
    <View style={[styles.error, variant === 'page' && styles.errorPage]}>
      <View style={styles.errorIcon}>
        <CircleAlert
          size={size.iconLg}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={color.dangerText}
        />
      </View>
      <Text variant="title2" accessibilityRole="header">
        {title}
      </Text>
      <Text variant="body" tone="secondary">
        {message}
      </Text>
      {onRetry && variant !== 'not-available' ? (
        <Button label="Try again" onPress={onRetry} />
      ) : null}
      {action}
      {code ? (
        <Text variant="caption" tone="tertiary">
          Code: {code}
        </Text>
      ) : null}
    </View>
  );
}

/** True when the device has no usable internet (captive portals count as offline). */
export function useOffline(): boolean {
  const [offline, setOffline] = useState(false);
  useEffect(
    () =>
      NetInfo.addEventListener((s) => {
        setOffline(s.isConnected === false || s.isInternetReachable === false);
      }),
    [],
  );
  return offline;
}

/**
 * A-15 offline banner (06 §12.31): global, neutral. Reading cached screens works; writes are
 * disabled and nothing is queued (MVP-D-053).
 */
export function OfflineBanner() {
  const offline = useOffline();
  const insets = useSafeAreaInsets();
  if (!offline) return null;
  return (
    <View style={[styles.overlay, { paddingTop: insets.top }]}>
      <Banner
        global
        tone="neutral"
        icon={WifiOff}
        title="You are offline"
        message="You can read what is already loaded. Changes are not saved until you reconnect."
      />
    </View>
  );
}

/** Restricted account notice for suspended and deletion-pending states (A-17, A-20). */
export function RestrictedNotice({
  kind,
  detail,
}: {
  kind: 'suspended' | 'deletion_pending';
  detail?: string;
}) {
  return kind === 'suspended' ? (
    <Banner
      tone="danger"
      title="Your account is on hold"
      message={
        detail ?? 'You can read your messages. New activity is paused while we review the account.'
      }
    />
  ) : (
    <Banner
      tone="warning"
      title="Deletion scheduled"
      message={
        detail ??
        'Your account will be deleted at the end of the grace period. You can cancel until then.'
      }
    />
  );
}

/** A-16 Force update: the installed version can no longer talk to Tatva safely (MVP-D-118). */
export function ForceUpdateScreen({ onUpdate }: { onUpdate?: () => void }) {
  return (
    <StatusScreen
      title="Time for an update."
      body="This version of Tatva can no longer connect safely. Update from the store; everything will be where you left it."
      action={onUpdate ? <Button label="Update Tatva" onPress={onUpdate} /> : undefined}
    />
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  banner: {
    flexDirection: 'row',
    gap: space[12],
    padding: space[16],
    borderRadius: radius.tile,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  bannerGlobal: { borderRadius: 0, borderWidth: 0 },
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: color.neutralBg,
    ...elevationLift,
  },
  bannerText: { flex: 1, gap: space[4] },
  skeleton: { gap: space[12] },
  skeletonRow: { flexDirection: 'row', gap: space[12] },
  bone: { backgroundColor: color.bgSunken },
  line: { height: space[12], borderRadius: radius.xs, marginBottom: space[8] },
  error: { gap: space[12], paddingVertical: space[24] },
  errorPage: { flex: 1, justifyContent: 'center' },
  errorIcon: {
    width: size.emptyIconCircle,
    height: size.emptyIconCircle,
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceRaised,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
