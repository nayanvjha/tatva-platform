import { Crop, Layers, Plus, StickyNote } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { canvasColor, space } from '@/theme';
import { Text } from '../Text';
import { BoardCanvas } from './BoardCanvas';
import { CanvasToolbar } from './CanvasToolbar';
import { EditorTopBar } from './EditorTopBar';
import { itemMap, PLACED, SAMPLE_DOC } from './fixtures';

const noop = () => undefined;

/** The board editor kit in the developer gallery (A4 11.2): BoardCanvas, CanvasToolbar, the top bar. */
export function EditorKit() {
  return (
    <View style={styles.root}>
      <Text variant="title3" accessibilityRole="header">
        BoardCanvas
      </Text>
      <View style={styles.pasteboard}>
        <BoardCanvas
          doc={SAMPLE_DOC}
          items={itemMap()}
          scale={0.4}
          mode="edit"
          selected={[PLACED.ai.id]}
        />
      </View>
      <View style={styles.pasteboard}>
        <BoardCanvas
          doc={{ ...SAMPLE_DOC, background: 'charcoal' }}
          items={itemMap()}
          scale={0.3}
          mode="present"
        />
      </View>
      <Text variant="title3" accessibilityRole="header">
        EditorTopBar
      </Text>
      <EditorTopBar
        name="Living room, Sector 56"
        status="Saved"
        canUndo
        canRedo={false}
        onDone={noop}
        onUndo={noop}
        onRedo={noop}
        onMore={noop}
      />
      <Text variant="title3" accessibilityRole="header">
        CanvasToolbar
      </Text>
      <CanvasToolbar
        tools={[
          { key: 'add', label: 'Add', icon: Plus, onPress: noop },
          { key: 'note', label: 'Note', icon: StickyNote, onPress: noop },
          { key: 'crop', label: 'Crop', icon: Crop, onPress: noop, disabled: true },
          { key: 'arrange', label: 'Arrange', icon: Layers, onPress: noop, active: true },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: space[12] },
  pasteboard: { alignItems: 'center', padding: space[16], backgroundColor: canvasColor.pasteboard },
});
