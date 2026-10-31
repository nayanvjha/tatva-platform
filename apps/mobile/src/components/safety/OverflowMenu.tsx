import type { LucideIcon } from 'lucide-react-native';
import { EllipsisVertical } from 'lucide-react-native';
import { View } from 'react-native';
import { ListRow } from '../Display';
import { IconButton } from '../IconButton';
import { BottomSheet } from '../Overlays';
import { MENU } from './copy';

export interface MenuItem {
  label: string;
  icon?: LucideIcon;
  destructive?: boolean;
  /** Drawn but not usable, with the reason in the supporting line (B-02 "This board is full."). */
  disabled?: boolean;
  disabledReason?: string;
  onPress: () => void;
}

/**
 * The phone overflow (components-content specimens 350 and 390, `_kit.js` menu): a sheet of rows,
 * so every item has a 44 pt target and a text label. Used by M-02, H-32, H-34 and the image
 * viewer, whose only items open A-22 (D-P8-33). The host decides when there is no menu (one's own
 * content, a former member).
 */
export function OverflowMenu({
  visible,
  title,
  items,
  onClose,
}: {
  visible: boolean;
  title: string;
  items: MenuItem[];
  onClose: () => void;
}) {
  return (
    <BottomSheet visible={visible} onClose={onClose} title={title}>
      <View>
        {items.map((item) => (
          <ListRow
            key={item.label}
            title={item.label}
            icon={item.icon}
            destructive={item.destructive}
            disabled={item.disabled}
            disabledReason={item.disabledReason}
            onPress={() => {
              onClose();
              item.onPress();
            }}
          />
        ))}
      </View>
    </BottomSheet>
  );
}

/** The trigger: a 44 pt icon button named "More options". */
export function OverflowButton({
  onPress,
  label = MENU.more,
}: {
  onPress: () => void;
  label?: string;
}) {
  return <IconButton icon={EllipsisVertical} label={label} onPress={onPress} />;
}
