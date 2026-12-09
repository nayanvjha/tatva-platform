import { ProfessionalUpdateResult, type ProfessionalSelf } from '@tatva/contracts';
import { useEffect, useRef, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { api } from '@/lib/api';
import { pickImage, useImageUpload, type PickedImage, type UploadPhase } from '@/lib/upload';
import { space } from '@/theme';
import { Button } from './Button';
import { Avatar } from './Display';
import { FieldMessage } from './FieldMessage';
import { Dialog, useToast } from './Overlays';
import { Banner } from './States';
import { Text } from './Text';
import { UploadRow } from './UploadRow';
import { CropSheet } from './pro/CropSheet';

/**
 * The profile photo on P-12 (media-upload sheet 23.11; stored as the avatar `cover_file_id`,
 * D-DA-P-08). The 96 Avatar with initials when there is none; tertiary photo actions beside it;
 * the UploadRow beneath while a new photo moves. The picked photo is cropped square first
 * (MVP-T5, the portfolio CropSheet with one shape; Cancel sends nothing), then resized and
 * re-encoded on the phone, uploaded straight to storage, checked by the worker, and only then
 * set on the profile, by itself, without waiting for Save. A held or refused photo never becomes the profile photo;
 * the current one stays.
 */
export function ProfileImage({
  pro,
  offline = false,
  onChanged,
  onPhase,
}: {
  pro: ProfessionalSelf;
  offline?: boolean;
  onChanged: () => void;
  /** The upload's phase, so P-12 can hold Save while the photo is being checked. */
  onPhase?: (phase: UploadPhase) => void;
}) {
  const upload = useImageUpload('cover');
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [cameraDenied, setCameraDenied] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [saving, setSaving] = useState(false);
  /** MVP-T5: the picked photo waiting on its square crop; nothing is sent until Use photo. */
  const [cropping, setCropping] = useState<PickedImage | null>(null);
  const applied = useRef<string | null>(null);
  const { phase, fileId, previewUri } = upload.state;
  const busy = phase === 'preparing' || phase === 'uploading' || phase === 'checking';
  const has = !!pro.cover_file_id;

  useEffect(() => onPhase?.(phase), [phase, onPhase]);

  async function setPhoto(id: string | null) {
    setSaving(true);
    setError(null);
    try {
      await api.request('/professionals/me', {
        method: 'PATCH',
        body: { cover_file_id: id },
        schema: ProfessionalUpdateResult,
      });
      onChanged();
      return true;
    } catch {
      setError("We couldn't update your profile photo. Try again.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  // Once the worker has approved the new photo, it becomes the profile photo by itself.
  useEffect(() => {
    if (phase !== 'ready' || !fileId || applied.current === fileId) return;
    applied.current = fileId;
    void setPhoto(fileId).then((ok) => {
      if (!ok) return;
      toast('Saved');
      void upload.reset();
    });
    // setPhoto, toast and upload.reset are stable for this purpose; the effect keys on the result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, fileId]);

  async function choose(source: 'library' | 'camera') {
    setError(null);
    const picked = await pickImage(source);
    if (picked === 'denied') {
      setCameraDenied(true);
      return;
    }
    setCameraDenied(false);
    if (picked) setCropping(picked);
  }

  const off = offline || busy || saving;
  // First photo: the local photo sits in the frame, dimmed, while it uploads. Replacing one: the
  // current photo stays until the new one is checked.
  const firstLocal = !has && (phase === 'preparing' || phase === 'uploading') ? previewUri : null;
  return (
    <View style={styles.wrap}>
      <View style={styles.block}>
        <View style={firstLocal ? styles.dim : undefined}>
          <Avatar name={pro.display_name} uri={firstLocal ?? pro.cover_image_url} size="xl" />
        </View>
        <View style={styles.actions}>
          <Button
            label={has ? 'Change photo' : 'Choose photo'}
            variant="tertiary"
            size="sm"
            fullWidth={false}
            disabled={off}
            onPress={() => void choose('library')}
          />
          <Button
            label="Take photo"
            variant="tertiary"
            size="sm"
            fullWidth={false}
            disabled={off}
            onPress={() => void choose('camera')}
          />
          {has ? (
            <Button
              label="Remove"
              variant="tertiary"
              size="sm"
              fullWidth={false}
              disabled={off}
              accessibilityHint="Remove profile photo"
              onPress={() => setConfirmRemove(true)}
            />
          ) : null}
        </View>
      </View>
      <UploadRow
        state={upload.state}
        label="Profile photo"
        heldCaption="This photo is held for review by Tatva. Your current photo stays."
        onCancel={() => void upload.reset()}
        onRetry={() => void upload.retry()}
        onRemove={() => void upload.reset()}
      />
      {cameraDenied ? (
        <Banner
          tone="neutral"
          icon="camera-off"
          title="Tatva can't use the camera."
          message="Allow camera access in Settings, or choose from your photos instead."
          action={
            <View style={styles.noticeActions}>
              <Button
                label="Open settings"
                variant="secondary"
                size="sm"
                fullWidth={false}
                onPress={() => void Linking.openSettings()}
              />
              <Button
                label="Choose from photos"
                variant="tertiary"
                size="sm"
                fullWidth={false}
                disabled={off}
                onPress={() => void choose('library')}
              />
            </View>
          }
        />
      ) : null}
      {error ? <FieldMessage message={error} /> : null}
      <Text variant="caption" tone="tertiary">
        {offline
          ? 'Connect to the internet to upload.'
          : "Shown at the top of your public profile once you're verified."}
      </Text>
      <CropSheet
        visible={cropping !== null}
        position={1}
        uri={cropping?.uri ?? null}
        crop={null}
        title="Crop profile photo"
        areaLabel="Profile photo, crop area"
        saveLabel="Use photo"
        aspects={SQUARE}
        photoRatio={cropping && cropping.height > 0 ? cropping.width / cropping.height : undefined}
        onSave={(crop) => {
          const picked = cropping;
          setCropping(null);
          if (picked) void upload.run({ ...picked, crop });
        }}
        onClose={() => setCropping(null)}
      />
      <Dialog
        visible={confirmRemove}
        title="Remove your profile photo?"
        body="Your profile will show your initials."
        confirmLabel="Remove"
        submittingLabel="Removing"
        cancelLabel="Keep"
        destructive
        submitting={saving}
        error={error}
        onConfirm={() => void setPhoto(null).then((ok) => ok && setConfirmRemove(false))}
        onCancel={() => setConfirmRemove(false)}
      />
    </View>
  );
}

/** A profile photo shows in a circle, so it is always cropped square. */
const SQUARE = ['1:1'] as const;

const styles = StyleSheet.create({
  wrap: { gap: space[8] },
  block: { flexDirection: 'row', alignItems: 'center', gap: space[16] },
  dim: { opacity: 0.45 },
  actions: { flex: 1, alignItems: 'flex-start' },
  noticeActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8], marginTop: space[4] },
});
