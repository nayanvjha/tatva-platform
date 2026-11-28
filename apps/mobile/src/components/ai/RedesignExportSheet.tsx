import { Icon } from '@tatva/icons/native';
import type { RedesignExport, RedesignExportKind } from '@tatva/contracts';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { redesignExportApi } from '@/lib/redesign';
import { color, size, space } from '@/theme';
import { Button } from '../Button';
import { BottomSheet } from '../Overlays';
import { Text } from '../Text';
import { ApiError } from '@/lib/api';
import { EXPORT, underReviewLine } from './redesign-copy';

export const EXPORT_POLL_MS = 1000;

type State =
  | { kind: 'starting' }
  | { kind: 'preparing'; exp: RedesignExport }
  | { kind: 'ready'; exp: RedesignExport }
  | { kind: 'failed'; message?: string };

/**
 * EC-011a download (spec EC-R-11; D-EC-11A01 to D-EC-11A06). Opening the sheet asks the server
 * for the PNG (J-41) and shows the real step it is on. When ready it says the pixel size and file
 * size before anything is downloaded; "Share or save" then fetches the file to the phone's cache,
 * hands it to the system share sheet, deletes the cached copy and asks the server to delete its
 * copy. The "Made with Tatva AI" mark is in the picture itself and cannot be switched off.
 */
export function RedesignExportSheet({
  versionId,
  kind,
  onClose,
}: {
  /** The version to export; null keeps the sheet closed. */
  versionId: string | null;
  kind: RedesignExportKind;
  onClose: () => void;
}) {
  const [state, setState] = useState<State>({ kind: 'starting' });
  const [sharing, setSharing] = useState(false);
  const started = useRef<string | null>(null);

  const start = (id: string) => {
    setState({ kind: 'starting' });
    redesignExportApi.create(id, kind).then(
      (exp) =>
        setState(exp.status === 'ready' ? { kind: 'ready', exp } : { kind: 'preparing', exp }),
      (err: unknown) =>
        setState(
          err instanceof ApiError && err.code === 'AI_OUTPUT_UNDER_REVIEW'
            ? { kind: 'failed', message: underReviewLine(err.details) }
            : { kind: 'failed' },
        ),
    );
  };

  // A new version or kind starts a new export.
  useEffect(() => {
    if (!versionId) {
      started.current = null;
      return;
    }
    const key = `${versionId}:${kind}`;
    if (started.current === key) return;
    started.current = key;
    start(versionId);
    // `start` is stable for a given kind; the key guards repeats.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versionId, kind]);

  // Progress polling while the picture is made.
  useEffect(() => {
    if (state.kind !== 'preparing') return;
    const t = setTimeout(() => {
      redesignExportApi.get(state.exp.id).then(
        (exp) => {
          if (exp.status === 'ready') setState({ kind: 'ready', exp });
          else if (exp.status === 'failed' || exp.status === 'cancelled')
            setState({ kind: 'failed' });
          else setState({ kind: 'preparing', exp });
        },
        () => setState({ kind: 'failed' }),
      );
    }, EXPORT_POLL_MS);
    return () => clearTimeout(t);
  }, [state]);

  const close = () => {
    if (state.kind === 'preparing' || state.kind === 'ready')
      void redesignExportApi.remove(state.exp.id).catch(() => undefined);
    started.current = null;
    setState({ kind: 'starting' });
    onClose();
  };

  const share = async () => {
    if (state.kind !== 'ready' || !state.exp.url) return;
    setSharing(true);
    const file = new File(Paths.cache, state.exp.file_name);
    try {
      if (file.exists) file.delete();
      await File.downloadFileAsync(state.exp.url, file);
      await Sharing.shareAsync(file.uri, {
        mimeType: 'image/png',
        UTI: 'public.png',
        dialogTitle: state.exp.file_name,
      });
    } catch {
      // Dismissing the share sheet is not an error.
    } finally {
      try {
        if (file.exists) file.delete();
      } catch {
        // Nothing to forget.
      }
      setSharing(false);
      close();
    }
  };

  return (
    <BottomSheet visible={versionId !== null} onClose={close} title={EXPORT.title}>
      <View style={styles.sheet} accessibilityLiveRegion="polite">
        <Text variant="small" tone="secondary">
          {EXPORT.lede}
        </Text>
        {state.kind === 'starting' || state.kind === 'preparing' ? (
          <>
            <Text variant="label">
              {state.kind === 'preparing' ? EXPORT.stage[state.exp.stage] : EXPORT.stage.queued}
            </Text>
            <Button label={EXPORT.stop} variant="tertiary" onPress={close} />
          </>
        ) : state.kind === 'ready' ? (
          <>
            <Icon name="image-download" size={size.iconLg} color={color.textPrimary} />
            <Text variant="title3">{EXPORT.ready}</Text>
            <Text variant="small" tone="secondary">
              {state.exp.file_name}
            </Text>
            {state.exp.width && state.exp.height && state.exp.byte_size !== null ? (
              <Text variant="small" tone="secondary">
                {EXPORT.size(state.exp.width, state.exp.height, state.exp.byte_size)}
              </Text>
            ) : null}
            <Button label={EXPORT.share} onPress={() => void share()} loading={sharing} />
            <Button label={EXPORT.done} variant="tertiary" onPress={close} />
          </>
        ) : (
          <>
            <Icon name="status-attention" size={size.iconLg} color={color.dangerText} />
            <Text variant="body">
              {state.kind === 'failed' && state.message ? state.message : EXPORT.failed}
            </Text>
            {versionId ? <Button label={EXPORT.retry} onPress={() => start(versionId)} /> : null}
            <Button label={EXPORT.done} variant="tertiary" onPress={close} />
          </>
        )}
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  sheet: { gap: space[8], alignItems: 'stretch' },
});
