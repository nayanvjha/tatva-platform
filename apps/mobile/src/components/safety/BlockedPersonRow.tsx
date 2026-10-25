import type { BlockedUser } from '@tatva/contracts';
import { StyleSheet, View } from 'react-native';
import { space } from '@/theme';
import { Button } from '../Button';
import { Avatar } from '../Display';
import { Dialog } from '../Overlays';
import { Text } from '../Text';
import { BLOCKED } from './copy';

/**
 * One blocked person (tatva-account `blkRow`): avatar 40, the name ("Former member" once erased),
 * "Homeowner" for a homeowner (a professional's name is already their profile name; the API
 * has no business name for a block, D-P10-51), and a tertiary "Unblock". Offline keeps
 * the row and turns Unblock off with the reason.
 */
export function BlockedPersonRow({
  person,
  offline = false,
  onUnblock,
}: {
  person: BlockedUser;
  offline?: boolean;
  onUnblock: () => void;
}) {
  return (
    <View style={styles.row}>
      <Avatar name={person.display_name} uri={person.avatar?.url ?? null} />
      <View style={styles.body}>
        <Text variant="label" numberOfLines={1}>
          {person.display_name}
        </Text>
        {person.is_professional ? null : (
          <Text variant="small" tone="secondary" numberOfLines={1}>
            {BLOCKED.homeowner}
          </Text>
        )}
      </View>
      <Button
        label={BLOCKED.unblock}
        accessibilityLabel={BLOCKED.unblockA11y(person.display_name)}
        variant="tertiary"
        size="sm"
        onPress={onUnblock}
        disabled={offline}
        reason={offline ? BLOCKED.offline : undefined}
      />
    </View>
  );
}

/**
 * The unblock confirm (SAFETY-004, account sheet 271 and 272, C-7): "Unblock {name}?" with the
 * consequence and that nobody is told; "Unblocking" while it runs.
 */
export function UnblockDialog({
  visible,
  name,
  submitting,
  onConfirm,
  onCancel,
}: {
  visible: boolean;
  name: string;
  submitting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog
      visible={visible}
      title={BLOCKED.unblockTitle(name)}
      body={BLOCKED.unblockBody}
      confirmLabel={BLOCKED.unblock}
      submittingLabel={BLOCKED.unblocking}
      submitting={submitting}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    paddingVertical: space[12],
  },
  body: { flex: 1, gap: space[2] },
});
