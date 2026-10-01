import {
  Ban,
  CalendarCheck,
  CalendarClock,
  CalendarX,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleMinus,
  CircleX,
  Clock,
  EyeOff,
  Loader,
  Pencil,
  ShieldAlert,
  ShieldCheck,
  X,
  type LucideIcon,
} from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Image, Pressable, StyleSheet, View, type ViewProps } from 'react-native';
import { color, elevation, radius, size, space, toneColor, typography, type Tone } from '@/theme';
import { Text } from './Text';

/** Card: surface with a hairline and soft shadow; never cards inside cards. */
export function Card({ children, style, ...rest }: ViewProps & { children: ReactNode }) {
  return (
    <View {...rest} style={[styles.card, style]}>
      {children}
    </View>
  );
}

/** Divider (06 §12.46), decorative by default. */
export function Divider({ inset = false }: { inset?: boolean }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={[styles.divider, inset && styles.dividerInset]}
    />
  );
}

/**
 * ListRow (06 §12.47): the whole row is one control. Trailing slot holds a chevron (navigation),
 * a value, or a Badge. Destructive rows use the destructive text colour.
 */
export function ListRow({
  title,
  supporting,
  icon: Icon,
  onPress,
  trailing,
  destructive = false,
  dense = false,
  disabled = false,
}: {
  title: string;
  supporting?: string;
  icon?: LucideIcon;
  onPress?: () => void;
  trailing?: ReactNode;
  destructive?: boolean;
  dense?: boolean;
  disabled?: boolean;
}) {
  const body = (
    <>
      {Icon ? (
        <View style={styles.rowIcon}>
          <Icon
            size={size.iconMd}
            strokeWidth={size.iconStroke}
            absoluteStrokeWidth
            color={destructive ? color.destructiveText : color.textSecondary}
          />
        </View>
      ) : null}
      <View style={styles.rowText}>
        <Text variant="body" style={destructive ? { color: color.destructiveText } : undefined}>
          {title}
        </Text>
        {supporting ? (
          <Text variant="small" tone="tertiary">
            {supporting}
          </Text>
        ) : null}
      </View>
      {trailing ??
        (onPress ? (
          <ChevronRight
            size={size.iconMd}
            strokeWidth={size.iconStroke}
            absoluteStrokeWidth
            color={color.textTertiary}
          />
        ) : null)}
    </>
  );
  const rowStyle = [styles.row, { minHeight: dense ? size.rowDense : size.row }];
  if (!onPress) return <View style={rowStyle}>{body}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={supporting ? `${title}, ${supporting}` : title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [...rowStyle, pressed && styles.rowPressed, disabled && styles.off]}
    >
      {body}
    </Pressable>
  );
}

/** Count badge (06 §12.20); hidden from assistive tech because the parent label carries the count. */
export function Badge({
  count,
  tone = 'primary',
}: {
  count: number;
  tone?: 'primary' | 'neutral';
}) {
  if (count <= 0) return null;
  const primary = tone === 'primary';
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.badge, { backgroundColor: primary ? color.actionPrimary : color.neutralBg }]}
    >
      <Text
        variant="caption"
        style={[styles.badgeText, { color: primary ? color.textOnAction : color.neutralText }]}
      >
        {count > 99 ? '99+' : String(count)}
      </Text>
    </View>
  );
}

/**
 * VerifiedBadge (06 §12.21): rendered only for verified professionals; never a score. Pressing
 * opens the verification facts (H-33) where the caller provides `onPress`.
 */
export function VerifiedBadge({
  compact = false,
  onPress,
}: {
  compact?: boolean;
  onPress?: () => void;
}) {
  const content = (
    <View style={[styles.verified, !compact && styles.verifiedPill]}>
      <ShieldCheck
        size={size.iconSm}
        strokeWidth={size.iconStroke}
        absoluteStrokeWidth
        color={color.verifiedIcon}
      />
      <Text variant="small" style={styles.verifiedText}>
        Verified
      </Text>
    </View>
  );
  if (!onPress) return content;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Verified by Tatva. See what was checked"
      onPress={onPress}
      hitSlop={space[8]}
    >
      {content}
    </Pressable>
  );
}

/** Status per 06 §3.6. Labels are drafts for the content owner. */
export const STATUS: Record<string, { tone: Tone; icon: LucideIcon; label: string }> = {
  'verification.not_started': { tone: 'neutral', icon: CircleDashed, label: 'Not started' },
  'verification.pending': { tone: 'info', icon: Clock, label: 'In review' },
  'verification.needs_more': { tone: 'warning', icon: CircleAlert, label: 'Needs more from you' },
  'verification.verified': { tone: 'success', icon: ShieldCheck, label: 'Verified' },
  'verification.rejected': { tone: 'danger', icon: CircleX, label: 'Not approved' },
  'verification.suspended': { tone: 'danger', icon: Ban, label: 'Suspended' },
  'file.pending': { tone: 'info', icon: Loader, label: 'Checking' },
  'file.clean': { tone: 'success', icon: CircleCheck, label: 'Ready' },
  'file.blocked': { tone: 'danger', icon: ShieldAlert, label: 'Blocked' },
  'portfolio.draft': { tone: 'neutral', icon: Pencil, label: 'Draft' },
  'portfolio.published': { tone: 'success', icon: CircleCheck, label: 'Published' },
  'portfolio.hidden': { tone: 'neutral', icon: EyeOff, label: 'Hidden' },
  'portfolio.held_for_review': { tone: 'warning', icon: Clock, label: 'Held for review' },
  'consultation.requested': { tone: 'info', icon: CalendarClock, label: 'Requested' },
  'consultation.scheduled': { tone: 'success', icon: CalendarCheck, label: 'Scheduled' },
  'consultation.declined': { tone: 'neutral', icon: CalendarX, label: 'Declined' },
  'account.suspended': { tone: 'danger', icon: Ban, label: 'Suspended' },
  'account.deletion_pending': { tone: 'warning', icon: Clock, label: 'Deletion scheduled' },
  'data_request.cancelled': { tone: 'neutral', icon: CircleMinus, label: 'Cancelled' },
};

/** StatusPill (06 §12.22): tone fill, icon and label; non-interactive. */
export function StatusPill({
  tone,
  icon: Icon,
  label,
}: {
  tone: Tone;
  icon: LucideIcon;
  label: string;
}) {
  const c = toneColor[tone];
  return (
    <View style={[styles.pill, { backgroundColor: c.bg }]}>
      <Icon size={size.iconSm} strokeWidth={size.iconStroke} absoluteStrokeWidth color={c.text} />
      <Text variant="caption" style={[styles.pillText, { color: c.text }]}>
        {label}
      </Text>
    </View>
  );
}

/** Avatar (06 §12.23): photo or up to two initials; falls back to initials if the image fails. */
export function Avatar({
  name,
  uri,
  size: sz = 'md',
}: {
  name: string;
  uri?: string | null;
  size?: keyof typeof size.avatar;
}) {
  const [failed, setFailed] = useState(false);
  const d = size.avatar[sz];
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');
  const frame = { width: d, height: d, borderRadius: radius.ctl };
  if (uri && !failed) {
    return (
      <Image
        source={{ uri }}
        accessibilityLabel={name}
        onError={() => setFailed(true)}
        style={[frame, styles.avatarImg]}
      />
    );
  }
  return (
    <View
      accessibilityLabel={name}
      accessibilityRole="image"
      style={[frame, styles.avatarInitials]}
    >
      <Text
        variant="label"
        style={{
          color: color.textSecondary,
          fontSize: Math.max(typography.caption.fontSize, d * 0.38),
        }}
      >
        {initials}
      </Text>
    </View>
  );
}

/** Tag (06 §12.17): static, neutral, never coloured. */
export function Tag({ label }: { label: string }) {
  return (
    <View style={styles.tag}>
      <Text variant="caption" tone="secondary">
        {label}
      </Text>
    </View>
  );
}

/** Removable chip for applied filters. */
export function RemovableChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <View style={styles.chip}>
      <Text variant="label" tone="secondary">
        {label}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Remove filter: ${label}`}
        onPress={onRemove}
        hitSlop={space[12]}
      >
        <X
          size={size.iconSm}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={color.textSecondary}
        />
      </Pressable>
    </View>
  );
}

/** FilterChip (06 §12.18): selected chips are bronze-filled. */
export function FilterChip({
  label,
  selected,
  onPress,
  single = false,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  single?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole={single ? 'radio' : 'button'}
      accessibilityState={single ? { checked: selected } : { selected }}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        selected && styles.chipOn,
        pressed && !selected && styles.chipPressed,
      ]}
    >
      <Text variant="label" style={{ color: selected ? color.selectedText : color.textSecondary }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Tabs (06 §12.45): 44 pt labels with a 2 pt bronze underline; not for app navigation. */
export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { key: T; label: string }[];
  value: T;
  onChange: (key: T) => void;
}) {
  return (
    <View accessibilityRole="tablist" style={styles.tabs}>
      {tabs.map((t) => {
        const active = t.key === value;
        return (
          <Pressable
            key={t.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(t.key)}
            style={styles.tab}
          >
            <Text variant="label" tone={active ? 'primary' : 'secondary'}>
              {t.label}
            </Text>
            <View style={[styles.tabLine, active && styles.tabLineOn]} />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: space[16],
    gap: space[8],
    borderRadius: radius.card,
    backgroundColor: color.surfaceCard,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    ...elevation.soft,
  },
  divider: { height: size.hairline, backgroundColor: color.borderSubtle },
  dividerInset: { marginLeft: space[48] },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[12], paddingVertical: space[8] },
  rowPressed: { backgroundColor: color.bgSubtle },
  rowIcon: { width: space[40], alignItems: 'center' },
  rowText: { flex: 1, gap: space[2] },
  off: { opacity: 0.5 },
  badge: {
    minWidth: size.badge,
    height: size.badge,
    borderRadius: radius.ctl,
    paddingHorizontal: space[4] + space[2],
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontVariant: ['tabular-nums'] },
  verified: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  verifiedPill: {
    minHeight: size.pill,
    paddingHorizontal: space[12],
    borderRadius: radius.ctl,
    backgroundColor: color.verifiedBg,
    alignSelf: 'flex-start',
  },
  verifiedText: { color: color.verifiedText },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[4],
    minHeight: size.pill,
    paddingHorizontal: space[12],
    borderRadius: radius.ctl,
    alignSelf: 'flex-start',
  },
  pillText: { fontVariant: ['tabular-nums'] },
  avatarImg: { backgroundColor: color.bgSunken },
  avatarInitials: {
    backgroundColor: color.neutralBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tag: {
    minHeight: size.tag,
    paddingHorizontal: size.tagPadX,
    borderRadius: radius.ctl,
    backgroundColor: color.neutralBg,
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    minHeight: size.chip,
    paddingHorizontal: size.chipPadX,
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceRaised,
    borderWidth: size.hairline,
    borderColor: color.borderDefault,
  },
  chipOn: { backgroundColor: color.selectedBg, borderColor: color.selectedBg },
  chipPressed: { borderColor: color.borderStrong },
  tabs: {
    flexDirection: 'row',
    gap: space[24],
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
  },
  tab: { minHeight: size.target, justifyContent: 'center', gap: space[8] },
  tabLine: { height: size.indicator, backgroundColor: 'transparent' },
  tabLineOn: { backgroundColor: color.actionPrimary },
});
