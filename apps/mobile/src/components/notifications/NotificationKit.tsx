import type { Notification } from '@tatva/contracts';
import {
  BadgeCheck,
  BellOff,
  Lock,
  MessageCircle,
  ShieldAlert,
  UserRound,
  type LucideIcon,
} from 'lucide-react-native';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { noticeTime } from '@/lib/dates';
import { color, radius, size, space } from '@/theme';
import { Button } from '../Button';
import { Switch } from '../Choice';
import { StatusPill, Tag } from '../Display';
import { BottomSheet, Dialog } from '../Overlays';
import { Banner } from '../States';
import { Text } from '../Text';
import { A08, A13, A19, ROLE_PROMPT, type Side } from './copy';

const GROUP_ICON: Record<string, LucideIcon> = {
  messages: MessageCircle,
  verification: BadgeCheck,
  safety: ShieldAlert,
  account: UserRound,
  security: Lock,
};

/**
 * Which role a notice belongs to, for the dual-role tag and the role prompt (D-P11-17). Codes
 * that only one side receives say so; a message notice can be either side, so it has none.
 */
export function noticeSide(
  n: Pick<Notification, 'event_code' | 'event_group' | 'deep_link'>,
): Side | null {
  if (n.event_group === 'verification') return 'professional';
  if (['NTF-14', 'NTF-15', 'NTF-16'].includes(n.event_code)) return 'professional';
  if (n.deep_link?.startsWith('/pro/')) return 'professional';
  if (n.event_code === 'NTF-18') return 'homeowner';
  return null;
}

/**
 * NotificationRow (tatva-notifications A-13 rows, kit `notif` 463): a 40 icon circle per group,
 * the stored title (500 weight while unread), the body clamped to two lines, the time (C-15), the
 * 8 px bronze dot with the hidden word "Unread", the stale lines, and the role tag for a dual-role
 * member. Titles and bodies are plain text, never links or markup.
 */
export function NotificationRow({
  notice: n,
  onPress,
  dualRole = false,
  now = new Date(),
}: {
  notice: Notification;
  onPress: () => void;
  dualRole?: boolean;
  now?: Date;
}) {
  const unread = n.read_at === null;
  const Icon = GROUP_ICON[n.event_group] ?? UserRound;
  const time = noticeTime(n.created_at, now);
  const side = dualRole ? noticeSide(n) : null;
  const title = n.stale ? A13.staleTitle : n.title;
  const body = n.stale ? A13.staleRow : n.body;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={A13.rowA11y(unread, title, body, time)}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={[styles.icon, n.stale && styles.iconStale]}>
        <Icon
          size={size.iconMd}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={n.stale ? color.textTertiary : color.textSecondary}
        />
      </View>
      <View style={styles.texts}>
        <View style={styles.titleLine}>
          <Text
            variant="body"
            numberOfLines={2}
            style={[styles.flex, unread ? styles.unreadTitle : undefined]}
            tone={n.stale ? 'tertiary' : undefined}
          >
            {title}
          </Text>
          <Text variant="caption" tone="tertiary">
            {time}
          </Text>
        </View>
        {body ? (
          <Text variant="small" tone="secondary" numberOfLines={2}>
            {body}
          </Text>
        ) : null}
        {side ? (
          <View style={styles.tag}>
            <Tag label={ROLE_PROMPT.tag(side)} />
          </View>
        ) : null}
      </View>
      {unread ? (
        <View style={styles.dot} accessibilityElementsHidden importantForAccessibility="no">
          <Text style={styles.hidden}>{A13.unread}</Text>
        </View>
      ) : (
        <View style={styles.dotSpace} />
      )}
    </Pressable>
  );
}

/**
 * A-08 (tatva-notifications 228 to 251): why to allow notifications, for each role, before the
 * phone's own dialog. "Turn on notifications" shows "Turning on" while the dialog is up; offline
 * turns it off with the reason. The denied variant (from A-19 only) sends the member to the
 * phone's settings.
 */
export function A08Sheet({
  visible,
  side,
  denied = false,
  offline = false,
  allowing = false,
  onAllow,
  onNotNow,
  onOpenSettings = () => void Linking.openSettings(),
}: {
  visible: boolean;
  side: Side;
  denied?: boolean;
  offline?: boolean;
  allowing?: boolean;
  onAllow: () => void;
  onNotNow: () => void;
  onOpenSettings?: () => void;
}) {
  if (denied) {
    return (
      <BottomSheet
        visible={visible}
        onClose={onNotNow}
        title={A08.deniedTitle}
        footer={
          <View style={styles.actions}>
            <Button label={A08.openSettings} onPress={onOpenSettings} />
            <Button label={A08.notNow} variant="tertiary" onPress={onNotNow} />
          </View>
        }
      >
        <Text variant="body" tone="secondary">
          {A08.deniedBody}
        </Text>
      </BottomSheet>
    );
  }
  return (
    <BottomSheet
      visible={visible}
      onClose={onNotNow}
      title={A08.title[side]}
      dismissible={!allowing}
      footer={
        <View style={styles.actions}>
          <Button
            label={A08.allow}
            loading={allowing}
            loadingLabel={A08.allowing}
            disabled={offline}
            reason={offline ? A08.offline : undefined}
            onPress={onAllow}
          />
          <Button label={A08.notNow} variant="tertiary" onPress={onNotNow} disabled={allowing} />
        </View>
      }
    >
      <View style={styles.reasons}>
        {A08.reasons[side].map((r, i) => {
          const Icon =
            side === 'professional'
              ? [BadgeCheck, MessageCircle, MessageCircle][i]!
              : [MessageCircle, UserRound, ShieldAlert][i]!;
          return (
            <View key={r} style={styles.reason}>
              <Icon
                size={size.iconMd}
                strokeWidth={size.iconStroke}
                absoluteStrokeWidth
                color={color.actionPrimary}
              />
              <Text variant="body" style={styles.flex}>
                {r}
              </Text>
            </View>
          );
        })}
      </View>
      <Text variant="small" tone="secondary">
        {A08.promise}
      </Text>
    </BottomSheet>
  );
}

export type PushStatus = 'on' | 'off' | 'blocked';

/** A-19 status row: "Notifications on this phone" with On, Off (and "Turn on") or Blocked. */
export function PushStatusRow({
  status,
  onTurnOn,
  onOpenSettings = () => void Linking.openSettings(),
}: {
  status: PushStatus;
  onTurnOn: () => void;
  onOpenSettings?: () => void;
}) {
  const pill =
    status === 'on'
      ? { tone: 'success' as const, label: A19.on, icon: BadgeCheck }
      : status === 'blocked'
        ? { tone: 'danger' as const, label: A19.blocked, icon: BellOff }
        : { tone: 'neutral' as const, label: A19.off, icon: BellOff };
  return (
    <View style={styles.statusRow} accessibilityLabel={`${A19.statusLabel}, ${pill.label}`}>
      <View style={styles.titleLine}>
        <Text variant="body" style={styles.flex}>
          {A19.statusLabel}
        </Text>
        <StatusPill tone={pill.tone} icon={pill.icon} label={pill.label} />
      </View>
      {status === 'off' ? (
        <Button label={A19.turnOn} variant="secondary" size="md" onPress={onTurnOn} />
      ) : null}
      {status === 'blocked' ? (
        <>
          <Text variant="small" tone="secondary">
            {A19.blockedLine}
          </Text>
          <Button label={A19.openSettings} variant="secondary" size="md" onPress={onOpenSettings} />
        </>
      ) : null}
    </View>
  );
}

export type ChoiceDisabled = 'never_asked' | 'push_off' | 'offline' | 'suspended' | null;

const DISABLED_REASON: Record<Exclude<ChoiceDisabled, null>, string> = {
  never_asked: A19.neverAsked,
  push_off: A19.pushOff,
  offline: A19.offline,
  suspended: A19.suspended,
};

/** The off-able row under "You choose": a Switch that saves at once, "Saved" for 2 s, or an error. */
export function ChoiceRow({
  side,
  enabled,
  onChange,
  saving = false,
  saved = false,
  error = null,
  disabled = null,
}: {
  side: Side;
  enabled: boolean;
  onChange: (next: boolean) => void;
  saving?: boolean;
  saved?: boolean;
  error?: string | null;
  disabled?: ChoiceDisabled;
}) {
  const copy = A19.messages[side];
  return (
    <View style={styles.choice}>
      <Switch
        label={copy.label}
        value={enabled}
        onChange={onChange}
        saving={saving}
        disabled={disabled !== null}
        disabledReason={disabled ? DISABLED_REASON[disabled] : undefined}
        error={error}
      />
      <Text variant="small" tone="secondary" accessibilityLabel={A19.choiceA11y(copy.label)}>
        {copy.help}
      </Text>
      {saved ? (
        <Text variant="caption" style={styles.saved} accessibilityLiveRegion="polite">
          {A19.saved}
        </Text>
      ) : null}
    </View>
  );
}

/** An "Always on" row (C-11): a lock and "Always on", no Switch; a tap explains why. */
export function AlwaysOnRow({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="text"
      accessibilityLabel={A19.lockedA11y(label)}
      onPress={onPress}
      style={({ pressed }) => [styles.lockedRow, pressed && styles.pressed]}
    >
      <Text variant="body" style={styles.flex}>
        {label}
      </Text>
      <Lock
        size={size.iconSm}
        strokeWidth={size.iconStroke}
        absoluteStrokeWidth
        color={color.textTertiary}
      />
      <Text variant="small" tone="tertiary">
        {A19.alwaysOn}
      </Text>
    </Pressable>
  );
}

/** The "Always on" labels per role (A-19): a dual-role member sees both sets. */
export function alwaysOnLabels(roles: { homeowner: boolean; professional: boolean }): string[] {
  if (roles.homeowner && roles.professional) {
    return [A19.locked.security, A19.locked.account, A19.locked.dualVerification];
  }
  if (roles.professional) return [A19.locked.proStanding, A19.locked.proSecurity];
  return [A19.locked.security, A19.locked.account];
}

/** "Switch to Professional to open this?" and the homeowner twin (A-13 dual role). */
export function RolePromptDialog({
  visible,
  to,
  switching = false,
  onConfirm,
  onCancel,
}: {
  visible: boolean;
  to: Side;
  switching?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog
      visible={visible}
      title={ROLE_PROMPT.title(to)}
      body={ROLE_PROMPT.body(to)}
      confirmLabel={ROLE_PROMPT.confirm(to)}
      submittingLabel={ROLE_PROMPT.switching}
      submitting={switching}
      cancelLabel={ROLE_PROMPT.cancel}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

/** The professional's banner on A-13 when this phone cannot take pushes. */
export function PushOffBanner({ onTurnOn }: { onTurnOn: () => void }) {
  return (
    <Banner
      tone="warning"
      icon={BellOff}
      title={A13.pushOff}
      action={
        <Button
          label={A13.turnOn}
          variant="tertiary"
          size="sm"
          fullWidth={false}
          onPress={onTurnOn}
        />
      }
    />
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: space[12],
    paddingHorizontal: size.gutter,
    paddingVertical: space[12],
    minHeight: size.row,
    backgroundColor: color.surfaceCard,
  },
  pressed: { backgroundColor: color.bgSubtle },
  icon: {
    width: space[40],
    height: space[40],
    borderRadius: radius.ctl,
    backgroundColor: color.bgSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconStale: { backgroundColor: color.bgSunken },
  texts: { flex: 1, gap: space[4] },
  titleLine: { flexDirection: 'row', alignItems: 'flex-start', gap: space[8] },
  flex: { flex: 1 },
  unreadTitle: { fontWeight: '500' },
  tag: { flexDirection: 'row' },
  dot: {
    width: space[8],
    height: space[8],
    borderRadius: radius.ctl,
    backgroundColor: color.actionPrimary,
    marginTop: space[8],
    overflow: 'hidden',
  },
  dotSpace: { width: space[8] },
  hidden: { width: 1, height: 1, opacity: 0 },
  actions: { gap: space[8] },
  reasons: { gap: space[12], marginBottom: space[16] },
  reason: { flexDirection: 'row', gap: space[12], alignItems: 'flex-start' },
  statusRow: { gap: space[8], paddingVertical: space[12] },
  choice: { gap: space[4] },
  saved: { color: color.successText },
  lockedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    minHeight: size.target,
  },
});
