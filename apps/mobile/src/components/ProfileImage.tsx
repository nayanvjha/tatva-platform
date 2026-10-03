import { ProfessionalUpdateResult, type ProfessionalSelf } from '@tatva/contracts';
import { Camera, ImagePlus } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { api } from '@/lib/api';
import { pickImage, useImageUpload } from '@/lib/upload';
import { color, radius, space } from '@/theme';
import { Button } from './Button';
import { FieldMessage } from './FieldMessage';
import { Text } from './Text';
import { UploadRow } from './UploadRow';

/**
 * The professional's profile image (`cover`, 08 §2.6) on P-12. The photo is resized and re-encoded
 * on the phone, uploaded straight to storage, checked by the worker (metadata removed, moderation),
 * and only then set on the profile. A held image never becomes the profile image.
 */
export function ProfileImage({ pro, onChanged }: { pro: ProfessionalSelf; onChanged: () => void }) {
  const upload = useImageUpload('cover');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const applied = useRef<string | null>(null);
  const busy = ['preparing', 'uploading', 'checking'].includes(upload.state.phase);

  async function setCover(fileId: string | null) {
    setSaving(true);
    setError(null);
    try {
      await api.request('/professionals/me', {
        method: 'PATCH',
        body: { cover_file_id: fileId },
        schema: ProfessionalUpdateResult,
      });
      onChanged();
      return true;
    } catch {
      setError("We couldn't update your profile image. Try again.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  // Once the worker has approved the new image, it becomes the profile image.
  const { phase, fileId } = upload.state;
  useEffect(() => {
    if (phase !== 'ready' || !fileId || applied.current === fileId) return;
    applied.current = fileId;
    void setCover(fileId).then((ok) => {
      if (ok) void upload.reset();
    });
    // setCover and upload.reset are stable for this purpose; the effect keys on the result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, fileId]);

  async function choose(source: 'library' | 'camera') {
    setError(null);
    const picked = await pickImage(source);
    if (picked === 'denied') {
      setError('Allow camera access for Tatva in Settings to take a photo.');
      return;
    }
    if (picked) void upload.run(picked);
  }

  return (
    <View style={styles.wrap}>
      <Text variant="label">Profile image</Text>
      {pro.cover_image_url ? (
        <Image
          source={{ uri: pro.cover_image_url }}
          style={styles.image}
          resizeMode="cover"
          accessibilityLabel="Your profile image"
        />
      ) : (
        <View style={[styles.image, styles.empty]}>
          <Text variant="small" tone="secondary">
            No profile image yet. A photo of you or your work helps homeowners recognise you.
          </Text>
        </View>
      )}
      <UploadRow
        state={upload.state}
        label="Profile image"
        onCancel={() => void upload.reset()}
        onRetry={() => void upload.retry()}
        onRemove={() => void upload.reset()}
      />
      {error ? <FieldMessage message={error} /> : null}
      {busy ? null : (
        <View style={styles.actions}>
          <Button
            label={pro.cover_image_url ? 'Change photo' : 'Choose photo'}
            variant="secondary"
            size="md"
            icon={ImagePlus}
            fullWidth={false}
            disabled={saving}
            onPress={() => void choose('library')}
          />
          <Button
            label="Take photo"
            variant="secondary"
            size="md"
            icon={Camera}
            fullWidth={false}
            disabled={saving}
            onPress={() => void choose('camera')}
          />
          {pro.cover_file_id ? (
            <Button
              label="Remove"
              variant="tertiary"
              size="md"
              fullWidth={false}
              loading={saving}
              onPress={() => void setCover(null)}
            />
          ) : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[12] },
  image: {
    width: '100%',
    aspectRatio: 4 / 3,
    borderRadius: radius.img,
    backgroundColor: color.bgSunken,
  },
  empty: { alignItems: 'center', justifyContent: 'center', padding: space[24] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
});
