import { useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { API_BASE_URL } from '@/lib/config';
import { sessionStore } from '@/lib/session/store';
import { Text } from '../Text';

/**
 * G-17: a picture on a canvas, through the canvas file route (`GET /canvas/documents/{id}/files/
 * {fileId}`), which any member of the canvas may read and which re-checks licences on every read.
 * On screen it loads the display rung; off screen the thumbnail. A gone picture shows a neutral tile.
 */
export function CanvasImage({
  docId,
  fileId,
  onScreen,
  label,
}: {
  docId: string;
  fileId: string;
  onScreen: boolean;
  label: string;
}) {
  const [token, setToken] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void sessionStore
      .get()
      .then((t) => live && setToken(t))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  if (failed)
    return (
      <View style={styles.gone} accessibilityLabel={`${label}, image no longer available`}>
        <Text variant="caption" tone="secondary">
          Image no longer available
        </Text>
      </View>
    );
  return (
    <Image
      source={
        token
          ? {
              uri: `${API_BASE_URL}/canvas/documents/${encodeURIComponent(docId)}/files/${encodeURIComponent(fileId)}?variant=${onScreen ? 'display' : 'thumb'}`,
              headers: { Authorization: `Bearer ${token}` },
            }
          : undefined
      }
      style={StyleSheet.absoluteFill}
      resizeMode="cover"
      accessibilityLabel={label}
      onError={() => setFailed(true)}
    />
  );
}

const styles = StyleSheet.create({
  gone: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
});
