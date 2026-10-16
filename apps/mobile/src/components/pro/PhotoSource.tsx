import { CameraOff, ImageOff } from 'lucide-react-native';
import { Linking, StyleSheet, View } from 'react-native';
import { space } from '@/theme';
import { Button } from '../Button';
import { ListRow } from '../Display';
import { BottomSheet } from '../Overlays';
import { Banner } from '../States';
import { Text } from '../Text';

/** media-upload "Source sheet, portfolio", "Camera denied", "Photo library unavailable". */
export const PHOTO_SOURCE_COPY = {
  title: 'Add photos',
  library: 'Choose from photos',
  camera: 'Take a photo',
  note: 'You can choose several photos at once. Location data is removed from every photo.',
  cameraTitle: "Tatva can't use the camera.",
  cameraBody: 'Allow camera access in Settings, or choose from your photos instead.',
  libraryTitle: "Tatva can't open your photos.",
  libraryBody: 'Allow photo access in Settings, or take a photo instead.',
} as const;

/**
 * The portfolio source sheet: two 56 rows and Cancel. "Choose from photos" opens the system
 * picker in multi-select, limited to the free places; the camera is asked for only after "Take a
 * photo" (no pre-prompt, F13).
 */
export function PhotoSourceSheet({
  visible,
  freeSlots,
  onClose,
  onLibrary,
  onCamera,
}: {
  visible: boolean;
  freeSlots: number;
  onClose: () => void;
  onLibrary: () => void;
  onCamera: () => void;
}) {
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={PHOTO_SOURCE_COPY.title}
      footer={<Button label="Cancel" variant="tertiary" size="md" onPress={onClose} />}
    >
      <ListRow
        title={PHOTO_SOURCE_COPY.library}
        supporting={`Pick up to ${freeSlots}`}
        onPress={onLibrary}
      />
      <ListRow title={PHOTO_SOURCE_COPY.camera} onPress={onCamera} />
      <Text variant="caption" tone="tertiary">
        {PHOTO_SOURCE_COPY.note}
      </Text>
    </BottomSheet>
  );
}

/**
 * Camera denied and photo library unavailable notices (media-upload, D-DA-P-10): "Open settings"
 * and the other path, which stays open.
 */
export function PhotoAccessNotice({
  kind,
  otherDisabled = false,
  onOther,
}: {
  kind: 'camera' | 'library';
  otherDisabled?: boolean;
  onOther: () => void;
}) {
  const camera = kind === 'camera';
  return (
    <Banner
      tone="neutral"
      icon={camera ? CameraOff : ImageOff}
      title={camera ? PHOTO_SOURCE_COPY.cameraTitle : PHOTO_SOURCE_COPY.libraryTitle}
      message={camera ? PHOTO_SOURCE_COPY.cameraBody : PHOTO_SOURCE_COPY.libraryBody}
      action={
        <View style={styles.actions}>
          <Button
            label="Open settings"
            variant="secondary"
            size="sm"
            fullWidth={false}
            onPress={() => void Linking.openSettings()}
          />
          <Button
            label={camera ? PHOTO_SOURCE_COPY.library : PHOTO_SOURCE_COPY.camera}
            variant="tertiary"
            size="sm"
            fullWidth={false}
            disabled={otherDisabled}
            onPress={onOther}
          />
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8], marginTop: space[4] },
});
