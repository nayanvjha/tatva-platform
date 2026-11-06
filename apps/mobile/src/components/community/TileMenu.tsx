import { EyeOff } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { BottomSheet } from '@/components/Overlays';
import { space } from '@/theme';
import { MEMBER } from './copy';

/**
 * The tile overflow menu (Track C Part 6a, D-TC-93): opened by a long press on a tile or the screen
 * reader's "More options" action. Today it holds "Not for me" only; it is never drawn for a guest.
 */
export function TileMenu({
  visible,
  onClose,
  onNotForMe,
  disabled = false,
}: {
  visible: boolean;
  onClose: () => void;
  onNotForMe: () => void;
  disabled?: boolean;
}) {
  return (
    <BottomSheet visible={visible} onClose={onClose} title={MEMBER.menuTitle}>
      <View style={menu.body}>
        <Button
          label={MEMBER.notForMe}
          variant="secondary"
          icon={EyeOff}
          disabled={disabled}
          onPress={() => {
            onClose();
            onNotForMe();
          }}
        />
      </View>
    </BottomSheet>
  );
}

const menu = StyleSheet.create({ body: { gap: space[8] } });
