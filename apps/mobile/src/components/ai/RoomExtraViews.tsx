import { ImagePlus, X } from 'lucide-react-native';
import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { IconButton } from '@/components/IconButton';
import { useToast } from '@/components/Overlays';
import { Text } from '@/components/Text';
import { aiApi } from '@/lib/ai';
import { ApiError } from '@/lib/api';
import { deviceCheck, pickRoomPhoto } from '@/lib/room-photo';
import { roomsApi } from '@/lib/rooms';
import { uploadFile, UploadFailed } from '@/lib/upload';
import { color, radius, space } from '@/theme';
import { RESULT, VIEWS, type PhotoResult } from './room-copy';

export interface ExtraView {
  fileId: string;
  uri: string;
  /** The photo check warned and the person kept it. */
  warned: boolean;
  lowResolution: boolean;
}

/**
 * EC-008 (D-EC-0801): more photos of the same room on AI-02, up to the room's limit. Each photo is
 * checked like the main one (when reading is set up), then added to the saved room. While reading
 * is "not set up" (`checked` false) photos are only saved, with the server's no-AI checks.
 */
export function RoomExtraViews({
  setId,
  max,
  checked,
  views,
  onChange,
}: {
  setId: string;
  /** How many photos the room may hold in all, the main view included. */
  max: number;
  checked: boolean;
  views: ExtraView[];
  onChange: (views: ExtraView[]) => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const left = max - 1 - views.length;

  async function add() {
    const picked = await pickRoomPhoto('library');
    if (!picked || picked === 'denied') return;
    const refused = deviceCheck(picked);
    if (refused) return toast(`${VIEWS.refused} ${RESULT[refused].title}`);
    setBusy(true);
    try {
      const { fileId } = await uploadFile(picked, 'ai_input');
      let warned = false;
      if (checked) {
        const check = await aiApi.checkRoomPhoto(fileId);
        warned = check.result === 'warn';
      }
      const set = await roomsApi.addPhoto(setId, fileId);
      const mine = set.photos.find((p) => p.file_id === fileId);
      onChange([
        ...views,
        {
          fileId,
          uri: picked.uri,
          warned,
          lowResolution: mine?.warnings.includes('low_resolution') ?? false,
        },
      ]);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'AI_PHOTO_REFUSED') {
        const reason = (err.details.reason as PhotoResult | undefined) ?? 'wrong_file';
        toast(`${VIEWS.refused} ${RESULT[reason].title}`);
      } else if (err instanceof UploadFailed && err.kind === 'too_large') {
        toast(`${VIEWS.refused} ${RESULT.too_large.title}`);
      } else {
        toast(VIEWS.failed);
      }
    } finally {
      setBusy(false);
    }
  }

  async function remove(fileId: string) {
    onChange(views.filter((v) => v.fileId !== fileId));
    await roomsApi.removePhoto(setId, fileId).catch(() => undefined);
  }

  return (
    <View style={styles.block} testID="room-extra-views">
      <Text variant="label">{VIEWS.title}</Text>
      <Text variant="caption" tone="tertiary">
        {left > 0 ? VIEWS.sub(left) : null}
      </Text>
      {views.map((v, i) => (
        <View key={v.fileId} style={styles.row}>
          <Image source={{ uri: v.uri }} style={styles.thumb} accessibilityIgnoresInvertColors />
          <View style={styles.rowText}>
            <Text variant="small">{VIEWS.view(i + 2)}</Text>
            {v.warned ? (
              <Text variant="caption" tone="secondary">
                {VIEWS.warned}
              </Text>
            ) : null}
            {v.lowResolution ? (
              <Text variant="caption" tone="secondary">
                {VIEWS.lowResolution}
              </Text>
            ) : null}
          </View>
          <IconButton
            icon={X}
            label={`${VIEWS.remove}, ${VIEWS.view(i + 2)}`}
            onPress={() => void remove(v.fileId)}
          />
        </View>
      ))}
      {left > 0 ? (
        <Button
          label={busy ? VIEWS.adding : VIEWS.add}
          icon={ImagePlus}
          variant="secondary"
          size="md"
          loading={busy}
          onPress={() => void add()}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: space[8] },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[12] },
  rowText: { flex: 1, gap: space[4] },
  thumb: {
    width: space[48],
    height: space[48],
    borderRadius: radius.ctl,
    backgroundColor: color.bgSunken,
  },
});
