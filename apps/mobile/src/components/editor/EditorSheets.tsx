import type { AlignEdge, ArrangeAction, CanvasBackground, CanvasOrientation } from '@tatva/core';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  BringToFront,
  ChevronDown,
  ChevronUp,
  SendToBack,
  type LucideIcon,
} from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';
import { canvasColor, color, space } from '@/theme';
import { Radio, Switch } from '../Choice';
import { Divider, FilterChip, ListRow } from '../Display';
import { BottomSheet } from '../Overlays';
import { Text } from '../Text';
import { EDITOR } from './copy';

/** Arrange (prompt 62.1, frame "Arrange sheet"): four layer actions and the layer caption. */
export function ArrangeSheet({
  visible,
  layer,
  of,
  onArrange,
  onClose,
}: {
  visible: boolean;
  layer: number;
  of: number;
  onArrange: (a: ArrangeAction) => void;
  onClose: () => void;
}) {
  const row = (title: string, a: ArrangeAction, icon: LucideIcon, disabled: boolean) => (
    <ListRow key={a} title={title} icon={icon} disabled={disabled} onPress={() => onArrange(a)} />
  );
  const top = layer >= of;
  const bottom = layer <= 1;
  return (
    <BottomSheet visible={visible} onClose={onClose} title={EDITOR.arrange}>
      {row(EDITOR.bringToFront, 'front', BringToFront, top)}
      {row(EDITOR.bringForward, 'forward', ChevronUp, top)}
      {row(EDITOR.sendBackward, 'backward', ChevronDown, bottom)}
      {row(EDITOR.sendToBack, 'back', SendToBack, bottom)}
      <Text variant="caption" tone="tertiary" style={styles.caption}>
        {EDITOR.layerCaption(layer, of)}
      </Text>
    </BottomSheet>
  );
}

const ALIGNS: { edge: AlignEdge; label: string; icon: LucideIcon }[] = [
  { edge: 'left', label: EDITOR.alignLeft, icon: AlignStartVertical },
  { edge: 'centre', label: EDITOR.alignCentre, icon: AlignCenterVertical },
  { edge: 'right', label: EDITOR.alignRight, icon: AlignEndVertical },
  { edge: 'top', label: EDITOR.alignTop, icon: AlignStartHorizontal },
  { edge: 'middle', label: EDITOR.alignMiddle, icon: AlignCenterHorizontal },
  { edge: 'bottom', label: EDITOR.alignBottom, icon: AlignEndHorizontal },
];

/**
 * Align (frames "Align sheet, several selected" and list view "Align"): with several selected,
 * "To each other" or "To the page" and Distribute evenly across or down; with one, the six aligns
 * to the page only.
 */
export function AlignSheet({
  visible,
  count,
  to,
  onTo,
  onAlign,
  onDistribute,
  onClose,
  title = EDITOR.align,
  subtitle,
}: {
  visible: boolean;
  count: number;
  to: 'page' | 'each';
  onTo: (to: 'page' | 'each') => void;
  onAlign: (edge: AlignEdge) => void;
  onDistribute: (axis: 'x' | 'y') => void;
  onClose: () => void;
  title?: string;
  subtitle?: string;
}) {
  const several = count > 1;
  return (
    <BottomSheet visible={visible} onClose={onClose} title={title}>
      {subtitle ? (
        <Text variant="small" tone="secondary">
          {subtitle}
        </Text>
      ) : null}
      {several ? (
        <View style={styles.chips}>
          <FilterChip
            single
            label={EDITOR.toEachOther}
            selected={to === 'each'}
            onPress={() => onTo('each')}
          />
          <FilterChip
            single
            label={EDITOR.toThePage}
            selected={to === 'page'}
            onPress={() => onTo('page')}
          />
        </View>
      ) : null}
      {ALIGNS.map((a) => (
        <ListRow key={a.edge} title={a.label} icon={a.icon} onPress={() => onAlign(a.edge)} />
      ))}
      {several ? (
        <>
          <Divider />
          <Text variant="label">{EDITOR.distributeEvenly}</Text>
          <View style={styles.chips}>
            <FilterChip label={EDITOR.across} selected={false} onPress={() => onDistribute('x')} />
            <FilterChip label={EDITOR.down} selected={false} onPress={() => onDistribute('y')} />
          </View>
        </>
      ) : null}
    </BottomSheet>
  );
}

/**
 * More (frame "More sheet, item selected"): Move, Open source, Set as board cover, Reset size,
 * Keep proportions; Edit for notes, text and swatches; an unavailable item offers only "Remove
 * from the page"; an image that did not load offers "Try again". No Rotate (D-A4-09).
 */
export function MoreSheet({
  visible,
  title,
  kind,
  gone,
  failed,
  sourceLine,
  keepProportions,
  caption,
  onMove,
  onEdit,
  onOpenSource,
  onCover,
  onResetSize,
  onKeepProportions,
  onCaption,
  onRetryImage,
  onRemove,
  onClose,
}: {
  visible: boolean;
  title: string;
  kind: string;
  gone: boolean;
  failed: boolean;
  sourceLine: string | null;
  keepProportions: boolean;
  caption: boolean;
  onMove: () => void;
  onEdit: () => void;
  onOpenSource: () => void;
  onCover: () => void;
  onResetSize: () => void;
  onKeepProportions: (on: boolean) => void;
  onCaption: (on: boolean) => void;
  onRetryImage: () => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const image = ['idea', 'product', 'ai_design', 'own_photo'].includes(kind);
  const editable = kind === 'note' || kind === 'label' || kind === 'colour_swatch';
  return (
    <BottomSheet visible={visible} onClose={onClose} title={title || EDITOR.more}>
      {gone ? (
        <ListRow title={EDITOR.removeFromPage} destructive onPress={onRemove} />
      ) : (
        <>
          {failed ? <ListRow title={EDITOR.tryAgain} onPress={onRetryImage} /> : null}
          <ListRow title={EDITOR.move} supporting={EDITOR.moveSub} onPress={onMove} />
          {editable ? <ListRow title={EDITOR.edit} onPress={onEdit} /> : null}
          {sourceLine ? (
            <ListRow title={EDITOR.openSource} supporting={sourceLine} onPress={onOpenSource} />
          ) : null}
          {image ? <ListRow title={EDITOR.setAsCover} onPress={onCover} /> : null}
          <ListRow title={EDITOR.resetSize} onPress={onResetSize} />
          {image ? (
            <Switch
              label={EDITOR.keepProportions}
              value={keepProportions}
              onChange={onKeepProportions}
            />
          ) : null}
          {kind !== 'label' ? (
            <Switch label={EDITOR.showCaption} value={caption} onChange={onCaption} />
          ) : null}
        </>
      )}
    </BottomSheet>
  );
}

/** "More options" (frame "Overflow, More options"): seven entries; Snap to guides is a Switch. */
export function OverflowSheet({
  visible,
  listView,
  snap,
  canPresent,
  canShare,
  presentReason,
  shareReason,
  onPresent,
  onShare,
  onListView,
  onPage,
  onSnap,
  onSelectSeveral,
  onHow,
  onClose,
}: {
  visible: boolean;
  listView: boolean;
  snap: boolean;
  canPresent: boolean;
  canShare: boolean;
  presentReason?: string;
  shareReason?: string;
  onPresent: () => void;
  onShare: () => void;
  onListView: () => void;
  onPage: () => void;
  onSnap: (on: boolean) => void;
  onSelectSeveral: () => void;
  onHow: () => void;
  onClose: () => void;
}) {
  return (
    <BottomSheet visible={visible} onClose={onClose} title={EDITOR.moreOptions}>
      <ListRow
        title={EDITOR.present}
        onPress={onPresent}
        disabled={!canPresent}
        disabledReason={presentReason}
      />
      <ListRow
        title={EDITOR.share}
        onPress={onShare}
        disabled={!canShare}
        disabledReason={shareReason}
      />
      <ListRow title={listView ? EDITOR.canvasView : EDITOR.listView} onPress={onListView} />
      <ListRow title={EDITOR.pageAndBackground} onPress={onPage} />
      <Switch label={EDITOR.snapToGuides} value={snap} onChange={onSnap} />
      <ListRow title={EDITOR.selectSeveral} onPress={onSelectSeveral} disabled={listView} />
      <ListRow title={EDITOR.howItWorks} onPress={onHow} />
    </BottomSheet>
  );
}

const GROUNDS: { key: CanvasBackground; label: string }[] = [
  { key: 'ivory', label: EDITOR.ivory },
  { key: 'white', label: EDITOR.white },
  { key: 'charcoal', label: EDITOR.charcoal },
];

/** "Page and background" (frame of the same name): three grounds and two orientations. */
export function PageSheet({
  visible,
  background,
  orientation,
  onBackground,
  onOrientation,
  onClose,
}: {
  visible: boolean;
  background: CanvasBackground;
  orientation: CanvasOrientation;
  onBackground: (b: CanvasBackground) => void;
  onOrientation: (o: CanvasOrientation) => void;
  onClose: () => void;
}) {
  return (
    <BottomSheet visible={visible} onClose={onClose} title={EDITOR.pageAndBackground}>
      <Text variant="label">{EDITOR.background}</Text>
      <View style={styles.grounds} accessibilityRole="radiogroup">
        {GROUNDS.map((g) => (
          <View key={g.key} style={styles.ground}>
            <Radio
              label={g.label}
              selected={background === g.key}
              onSelect={() => onBackground(g.key)}
              trailing={
                <View style={[styles.preview, { backgroundColor: canvasColor.page[g.key] }]} />
              }
            />
          </View>
        ))}
      </View>
      <Text variant="label">{EDITOR.orientation}</Text>
      <View accessibilityRole="radiogroup">
        <Radio
          label={EDITOR.portrait}
          selected={orientation === 'portrait'}
          onSelect={() => onOrientation('portrait')}
        />
        <Radio
          label={EDITOR.landscape}
          selected={orientation === 'landscape'}
          onSelect={() => onOrientation('landscape')}
        />
      </View>
      <Text variant="caption" tone="tertiary">
        {EDITOR.charcoalCaption}
      </Text>
    </BottomSheet>
  );
}

/** "How the canvas works" (frame of the same name): four line diagrams and two rows. */
export function HowSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const items: { caption: string; draw: 'item' | 'pan' | 'two' | 'pinch' }[] = [
    { caption: EDITOR.howOneFingerItem, draw: 'item' },
    { caption: EDITOR.howOneFingerEmpty, draw: 'pan' },
    { caption: EDITOR.howTwoFingers, draw: 'two' },
    { caption: EDITOR.howPinchSelected, draw: 'pinch' },
  ];
  return (
    <BottomSheet visible={visible} onClose={onClose} title={EDITOR.howItWorks}>
      <View style={styles.diagrams}>
        {items.map((d) => (
          <View key={d.draw} style={styles.diagram}>
            <Diagram kind={d.draw} />
            <Text variant="caption" tone="secondary" style={styles.centre}>
              {d.caption}
            </Text>
          </View>
        ))}
      </View>
      <ListRow title={EDITOR.howWithoutGestures} supporting={EDITOR.howWithoutGesturesSub} />
      <ListRow title={EDITOR.howUndo} supporting={EDITOR.howUndoSub} />
    </BottomSheet>
  );
}

/** Line drawings in tertiary strokes, no illustration style (prompt 62.3 acceptance). */
function Diagram({ kind }: { kind: 'item' | 'pan' | 'two' | 'pinch' }) {
  const stroke = color.textTertiary;
  const sel = canvasColor.selection;
  return (
    <Svg
      width={96}
      height={72}
      viewBox="0 0 96 72"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Rect x={4} y={4} width={88} height={64} rx={4} stroke={stroke} fill="none" strokeWidth={1} />
      {kind === 'item' || kind === 'pinch' ? (
        <Rect
          x={28}
          y={20}
          width={40}
          height={30}
          stroke={kind === 'pinch' ? sel : stroke}
          fill="none"
          strokeWidth={1.5}
        />
      ) : null}
      {kind === 'item' ? <Path d="M48 35 L70 50" stroke={stroke} strokeWidth={1} /> : null}
      {kind === 'pan' ? (
        <Path d="M30 36 L66 36 M60 30 L66 36 L60 42" stroke={stroke} strokeWidth={1} fill="none" />
      ) : null}
      {kind === 'two' || kind === 'pinch' ? (
        <>
          <Circle cx={kind === 'two' ? 34 : 30} cy={46} r={5} stroke={stroke} fill="none" />
          <Circle cx={kind === 'two' ? 62 : 66} cy={26} r={5} stroke={stroke} fill="none" />
          <Line
            x1={kind === 'two' ? 38 : 34}
            y1={43}
            x2={kind === 'two' ? 58 : 62}
            y2={29}
            stroke={stroke}
            strokeDasharray="2 3"
          />
        </>
      ) : (
        <Circle cx={48} cy={35} r={5} stroke={stroke} fill="none" />
      )}
    </Svg>
  );
}

const styles = StyleSheet.create({
  caption: { paddingTop: space[8] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8], paddingVertical: space[8] },
  grounds: { gap: space[4] },
  ground: {},
  preview: { width: space[32], height: space[24], borderWidth: 1, borderColor: color.borderSubtle },
  diagrams: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space[16],
    justifyContent: 'space-between',
  },
  diagram: { width: '46%', alignItems: 'center', gap: space[4] },
  centre: { textAlign: 'center' },
});
