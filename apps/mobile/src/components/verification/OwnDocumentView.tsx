import { useState } from 'react';
import { Image, ScrollView, StyleSheet } from 'react-native';
import { usePrivateLink } from '@/lib/private-link';
import { P06_COPY } from '@/lib/verification';
import { color, radius } from '@/theme';
import { Button } from '../Button';
import { BottomSheet } from '../Overlays';
import { Text } from '../Text';
import { DocumentOutline } from './CaptureSheets';

/** What the owner view shows: the photo on this phone, or the uploaded file by its id. */
export type OwnPhoto = { uri: string } | { fileId: string };

/**
 * The owner's own view of a document photo (media-upload "Owner's own view of a document"):
 * opened from the 48 thumbnail on P-06. A photo still on the phone shows from its local copy;
 * a restored one opens from the owner's short-lived signed link (`GET /files/{id}/link`, loaded
 * with no Authorization header and no redirect, LIVE-03). It is
 * never cached to the public image network and never shown at large size on shared screens.
 */
export function OwnDocumentView({
  visible,
  title,
  photo,
  onClose,
}: {
  visible: boolean;
  title: string;
  photo: OwnPhoto | null;
  onClose: () => void;
}) {
  const fileId = photo && 'fileId' in photo ? photo.fileId : null;
  const shown = photo ? ('uri' in photo ? photo.uri : photo.fileId) : null;
  // A failure belongs to the photo that failed; opening another starts clean.
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const link = usePrivateLink(visible ? fileId : null, 'display');
  const failed = shown !== null && (failedFor === shown || (fileId !== null && link.failed));
  const setFailed = () => setFailedFor(shown);
  const source = photo && 'uri' in photo ? { uri: photo.uri } : link.url ? { uri: link.url } : null;
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={title}
      footer={<Button label="Close" variant="tertiary" size="md" onPress={onClose} />}
    >
      <ScrollView
        maximumZoomScale={4}
        minimumZoomScale={1}
        centerContent
        style={styles.frame}
        accessibilityLabel={`${title}. Pinch to zoom.`}
      >
        {source && !failed ? (
          <Image
            source={source}
            style={styles.image}
            resizeMode="contain"
            accessibilityIgnoresInvertColors
            onError={setFailed}
          />
        ) : (
          <DocumentOutline />
        )}
      </ScrollView>
      <Text variant="caption" tone="tertiary">
        {failed ? 'This photo could not be loaded' : P06_COPY.ownView}
      </Text>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: '100%',
    aspectRatio: 4 / 3,
    borderRadius: radius.tile,
    backgroundColor: color.bgSunken,
  },
  image: { width: '100%', aspectRatio: 4 / 3 },
});
