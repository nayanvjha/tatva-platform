import type { DesignExportFormat } from '@tatva/contracts';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Box, PencilRuler } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { ListRow } from '@/components/Display';
import { BottomSheet, useToast } from '@/components/Overlays';
import { useOffline } from '@/components/States';
import { Text } from '@/components/Text';
import { exportDesign } from '@/lib/design';
import { color, space } from '@/theme';
import { DS } from './copy';

/** What the share sheet is told about each file (D-TB-94). */
const SHARE: Record<DesignExportFormat, { mimeType: string; UTI: string }> = {
  dxf: { mimeType: 'application/dxf', UTI: 'com.autodesk.dxf' },
  glb: { mimeType: 'model/gltf-binary', UTI: 'org.khronos.gltf.binary' },
};

/**
 * TB-10 (D-TB-92, D-TB-94): the editor's Export sheet. A row asks the server for the last saved
 * scene as a DXF plan or a glTF model, writes it to the cache and opens the share sheet, the
 * PresentScreen pattern. Off while offline; a failure is a toast; nothing is tracked (D-AID-17).
 */
export function ExportSheet({
  projectId,
  visible,
  dirty,
  onClose,
}: {
  projectId: string;
  visible: boolean;
  /** Unsaved edits: the file is made from the last saved version, so the sheet says so. */
  dirty: boolean;
  onClose: () => void;
}) {
  const toast = useToast();
  const offline = useOffline();
  const [busy, setBusy] = useState<DesignExportFormat | null>(null);

  const run = async (format: DesignExportFormat) => {
    setBusy(format);
    let file: File | null = null;
    try {
      const out = await exportDesign(projectId, format);
      file = new File(Paths.cache, out.filename);
      if (file.exists) file.delete();
      file.create();
      file.write(out.data_base64, { encoding: 'base64' });
      try {
        await Sharing.shareAsync(file.uri, { ...SHARE[format], dialogTitle: out.filename });
      } catch {
        // Dismissing the share sheet is not an error (the PresentScreen rule).
      }
      onClose();
    } catch {
      // Closed first so the toast is not under the sheet.
      onClose();
      toast(DS.exportFailed);
    } finally {
      try {
        if (file?.exists) file.delete();
      } catch {
        // Nothing to forget.
      }
      setBusy(null);
    }
  };

  const row = (format: DesignExportFormat, title: string, hint: string, testID: string) => (
    <ListRow
      testID={testID}
      icon={format === 'dxf' ? PencilRuler : Box}
      title={title}
      supporting={busy === format ? DS.exportPreparing : hint}
      disabled={offline || busy !== null}
      disabledReason={offline ? DS.exportOffline : undefined}
      onPress={() => void run(format)}
      trailing={
        busy === format ? (
          <ActivityIndicator color={color.textTertiary} accessibilityLabel={DS.exportPreparing} />
        ) : undefined
      }
    />
  );

  return (
    <BottomSheet
      visible={visible}
      onClose={() => (busy ? undefined : onClose())}
      title={DS.exportTitle}
    >
      <View style={styles.sheet} testID="export-sheet">
        {row('dxf', DS.exportDxf, DS.exportDxfHint, 'export-dxf')}
        {row('glb', DS.exportGlb, DS.exportGlbHint, 'export-glb')}
        <Text variant="small" tone="secondary">
          {DS.exportLead}
        </Text>
        {dirty ? (
          <Text variant="caption" tone="tertiary" testID="export-saved-only">
            {DS.exportSavedOnly}
          </Text>
        ) : null}
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  sheet: { gap: space[8], paddingBottom: space[16] },
});
