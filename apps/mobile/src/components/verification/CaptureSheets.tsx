import { Camera, Images, RectangleHorizontal, Scan, Sun } from 'lucide-react-native';
import { Image, ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { color, radius, size, space } from '@/theme';
import { Button } from '../Button';
import { ListRow } from '../Display';
import { BottomSheet } from '../Overlays';
import { Text } from '../Text';
import { VERIFICATION_COPY as C } from './copy';

/**
 * The outline drawing of a card inside four corner marks (media-upload DOCLINE). Never a
 * photograph or a realistic ID.
 */
export function DocumentOutline() {
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel="Line drawing: a card lying inside a frame with four corner marks"
      style={styles.outline}
    >
      <Svg width="100%" height="100%" viewBox="0 0 240 150" fill="none">
        <Path
          d="M8 28V8h20M212 8h20v20M232 122v20h-20M28 142H8v-20"
          stroke={color.textTertiary}
          strokeWidth={size.iconStroke}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Rect x={36} y={30} width={168} height={90} rx={8} stroke={color.textTertiary} />
        <Rect x={50} y={46} width={40} height={48} rx={4} stroke={color.textTertiary} />
        <Path
          d="M104 52h80M104 68h56M104 84h72M50 106h134"
          stroke={color.textTertiary}
          strokeWidth={size.iconStroke}
          strokeLinecap="round"
        />
      </Svg>
    </View>
  );
}

/**
 * The document source sheet (P-06 main sheet): "Add your photo ID", "Take a photo" and "Choose
 * from photos" as 56 rows, the caption on what a good photo is, and Cancel. Single select;
 * photos only (D-P5-02).
 */
export function DocumentSourceSheet({
  visible,
  short,
  onClose,
  onCamera,
  onLibrary,
}: {
  visible: boolean;
  /** The slot's short name: "photo ID", "business proof". */
  short: string;
  onClose: () => void;
  onCamera: () => void;
  onLibrary: () => void;
}) {
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={`Add your ${short}`}
      footer={<Button label="Cancel" variant="tertiary" size="md" onPress={onClose} />}
    >
      <ListRow title={C.takePhoto} icon={Camera} onPress={onCamera} />
      <ListRow title={C.choosePhotos} icon={Images} onPress={onLibrary} />
      <Text variant="caption" tone="tertiary">
        {C.sourceCaption}
      </Text>
    </BottomSheet>
  );
}

/**
 * "Take a clear photo" (media-upload 23.7): shown the first time "Take a photo" is chosen for a
 * document in a session. The outline drawing, three tips as rows, the Aadhaar line on the photo
 * ID slot only (PENDING COUNSEL), then "Open camera" and "Choose from photos". No "Don't show
 * again": it is short.
 */
export function DocumentGuidanceSheet({
  visible,
  photoId,
  onClose,
  onOpenCamera,
  onLibrary,
}: {
  visible: boolean;
  photoId: boolean;
  onClose: () => void;
  onOpenCamera: () => void;
  onLibrary: () => void;
}) {
  const tips = [RectangleHorizontal, Scan, Sun] as const;
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={C.guideTitle}
      footer={
        <View style={styles.footer}>
          <Button label={C.openCamera} size="lg" onPress={onOpenCamera} />
          <Button label={C.choosePhotos} variant="tertiary" size="md" onPress={onLibrary} />
        </View>
      }
    >
      <DocumentOutline />
      {C.guideTips.map((t, i) => (
        <ListRow key={t} title={t} icon={tips[i]} />
      ))}
      {photoId ? (
        <Text variant="caption" tone="tertiary">
          {C.guideAadhaar}
        </Text>
      ) : null}
    </BottomSheet>
  );
}

/**
 * "Can you read everything?" after capture: the photo just taken (pinch to zoom where the
 * platform allows), the caption, then "Use this photo" (primary) and "Retake" (secondary).
 */
export function DocumentReviewSheet({
  visible,
  uri,
  onClose,
  onUse,
  onRetake,
}: {
  visible: boolean;
  uri: string | null;
  onClose: () => void;
  onUse: () => void;
  onRetake: () => void;
}) {
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={C.reviewTitle}
      footer={
        <View style={styles.footer}>
          <Button label={C.usePhoto} size="lg" onPress={onUse} />
          <Button label={C.retake} variant="secondary" size="md" onPress={onRetake} />
        </View>
      }
    >
      <ScrollView
        maximumZoomScale={4}
        minimumZoomScale={1}
        centerContent
        style={styles.shot}
        accessibilityLabel="The photo you just took. Pinch to zoom."
      >
        {uri ? (
          <Image
            source={{ uri }}
            style={styles.shotImage}
            resizeMode="contain"
            accessibilityIgnoresInvertColors
          />
        ) : (
          <DocumentOutline />
        )}
      </ScrollView>
      <Text variant="caption" tone="tertiary">
        {C.reviewCaption}
      </Text>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  outline: { width: '100%', aspectRatio: 240 / 150, paddingVertical: space[8] },
  footer: { gap: space[8] },
  shot: {
    width: '100%',
    aspectRatio: 4 / 3,
    borderRadius: radius.tile,
    backgroundColor: color.bgSunken,
  },
  shotImage: { width: '100%', aspectRatio: 4 / 3 },
});
