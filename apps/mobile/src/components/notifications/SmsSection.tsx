import type { NotificationPreferences, PreferenceGroup } from '@tatva/contracts';
import { StyleSheet, View } from 'react-native';
import { space } from '@/theme';
import { Switch } from '../Choice';
import { Text } from '../Text';
import { A19 } from './copy';

const S = A19.sms;

/**
 * A-19 text messages (Scenario 2 W4.06): the account phone as its last four digits and one switch
 * per group that can carry an SMS ("Text messages for Messages"). Rendered only when the server
 * answers with `sms` and at least one SMS row (SMS notices on, a DLT template for a critical code);
 * otherwise A-19 is exactly as it was. The number itself never reaches the app.
 */
export function SmsSection({
  prefs,
  blocked,
  blockedReason,
  saving,
  onToggle,
}: {
  prefs: NotificationPreferences;
  /** Suspended or offline: nothing here can change. */
  blocked: boolean;
  blockedReason?: string;
  saving: string | null;
  onToggle: (group: PreferenceGroup['group'], enabled: boolean) => void;
}) {
  const sms = prefs.sms;
  const groups = prefs.groups.filter((g) => g.channel === 'sms');
  if (!sms || groups.length === 0) return null;
  return (
    <View style={styles.section}>
      <Text variant="eyebrow" tone="tertiary" accessibilityRole="header">
        {S.heading}
      </Text>
      <Text variant="small" tone="secondary">
        {S.phoneLine(sms.phone_last4)}
      </Text>
      {groups.map((g) => (
        <Switch
          key={g.group}
          label={S.rowLabel(A19.email.groups[g.group] ?? g.group)}
          value={g.enabled}
          locked={g.locked}
          onChange={(v) => onToggle(g.group, v)}
          saving={saving === g.group}
          disabled={blocked}
          disabledReason={blocked ? blockedReason : undefined}
        />
      ))}
      <Text variant="small" tone="secondary">
        {S.help}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[12] },
});
