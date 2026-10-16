import { Pressable, StyleSheet, useWindowDimensions } from 'react-native';
import { size } from '@/theme';
import { StatusPill } from '../Display';
import { OWNER_STATE, type OwnerState } from './copy';

/** At this width and below the chip collapses to its icon (P-10 header at 360). */
export const CHIP_COMPACT_MAX = 360;

export const chipName = (state: OwnerState) =>
  `Verification: ${OWNER_STATE[state].label}. Opens verification status`;

/**
 * The header verification chip (x-chipbtn): the 28 StatusPill inside a 44 button in the root
 * AppBar's trailing slot (P-10, P-13). It carries the owner state label (D-P7-21); on phones
 * 360 wide or less it collapses to the round icon form and keeps its full accessible name.
 * Pressing it opens P-11.
 */
export function VerificationChip({
  state,
  onPress,
  compact,
}: {
  state: OwnerState;
  onPress: () => void;
  /** Overrides the width rule (kit and tests). */
  compact?: boolean;
}) {
  const { width } = useWindowDimensions();
  const iconOnly = compact ?? width <= CHIP_COMPACT_MAX;
  const spec = OWNER_STATE[state];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={chipName(state)}
      onPress={onPress}
      style={styles.chip}
    >
      <StatusPill tone={spec.tone} icon={spec.icon} label={spec.label} iconOnly={iconOnly} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: size.target,
    minWidth: size.target,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
