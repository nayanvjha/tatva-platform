import { useEffect, useState } from 'react';
import { Image, type ImageStyle, type StyleProp } from 'react-native';
import { API_BASE_URL } from '@/lib/config';
import { sessionStore } from '@/lib/session/store';

/**
 * One of the member's own private images by file id (an `ai_input` photo or an `ai_output`
 * variation), through `GET /files/{id}`, the owner's short-lived private link, as the owner view of
 * a document photo does. Nothing is cached to a public image network.
 */
export function PrivateImage({
  fileId,
  variant = 'display',
  style,
  label,
}: {
  fileId: string;
  variant?: 'display' | 'thumb';
  style: StyleProp<ImageStyle>;
  label: string;
}) {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    sessionStore
      .get()
      .then((t) => active && setToken(t))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  return (
    <Image
      source={
        token
          ? {
              uri: `${API_BASE_URL}/files/${fileId}?variant=${variant}`,
              headers: { Authorization: `Bearer ${token}` },
            }
          : undefined
      }
      style={style}
      accessible
      accessibilityLabel={label}
      accessibilityIgnoresInvertColors
    />
  );
}
