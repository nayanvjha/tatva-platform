import type { BoardItem } from '@tatva/contracts';
import {
  aspectValue,
  cropToAspect,
  pageSize,
  type AlignEdge,
  type ArrangeAction,
  type CanvasDoc,
  type CropAspect,
  type CropInsets,
  type Placement,
} from '@tatva/core';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Ellipsis } from 'lucide-react-native';
import { useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { space } from '@/theme';
import { AITag } from '../ai/AITag';
import { Button } from '../Button';
import { Switch } from '../Choice';
import { FilterChip, ListRow } from '../Display';
import { IconButton } from '../IconButton';
import { BottomSheet } from '../Overlays';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { EDITOR } from './copy';
import { faceInfo, isImageKind, positionSummary } from './faces';

/**
 * List view (prompt 62.1 ACCESSIBILITY, frames "List view" and "Row actions" to "Align"): every
 * operation without gestures, for screen reader and switch users. Rows run top layer first; the
 * Page row comes last. Each action is a button and the screen announces its result.
 */
export function ListView({
  doc,
  items,
  onAdd,
  onRow,
  onPage,
}: {
  doc: CanvasDoc;
  items: ReadonlyMap<string, BoardItem>;
  onAdd: () => void;
  onRow: (p: Placement) => void;
  onPage: () => void;
}) {
  const rows = [...doc.placements].reverse();
  return (
    <FlatList
      testID="list-view"
      data={rows}
      keyExtractor={(p) => p.id}
      ListHeaderComponent={
        <View style={styles.head}>
          <Text variant="caption" tone="secondary">
            {EDITOR.listCaption(rows.length)}
          </Text>
          <Button
            label={EDITOR.add}
            variant="secondary"
            size="sm"
            fullWidth={false}
            onPress={onAdd}
          />
        </View>
      }
      renderItem={({ item: p }) => {
        const f = faceInfo(p, items);
        const layer = doc.placements.findIndex((q) => q.id === p.id) + 1;
        const name = f.gone ? EDITOR.noLongerAvailable : f.name;
        return (
          <ListRow
            title={`${f.kindWord}: ${name}`}
            supporting={`${EDITOR.layer} ${layer}${f.isAi ? ' · Made with AI' : ''}`}
            onPress={() => onRow(p)}
            trailing={
              <IconButton
                icon={Ellipsis}
                label={EDITOR.actionsFor(name)}
                onPress={() => onRow(p)}
              />
            }
          />
        );
      }}
      ListFooterComponent={
        <ListRow
          title={EDITOR.page}
          supporting={`${cap(doc.orientation)}, ${cap(doc.background)}`}
          onPress={onPage}
        />
      }
    />
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export type RowSheet = 'actions' | 'move' | 'size' | 'crop' | 'layer' | 'align' | null;

/** The row action sheets of list view, one at a time. */
export function RowSheets({
  sheet,
  placement,
  doc,
  items,
  announce,
  onSheet,
  onMove,
  onSetBox,
  onScale,
  onKeepProportions,
  onCrop,
  onArrange,
  onAlign,
  onDuplicate,
  onEdit,
  onOpenSource,
  onRemove,
}: {
  sheet: RowSheet;
  placement: Placement | null;
  doc: CanvasDoc;
  items: ReadonlyMap<string, BoardItem>;
  announce: string | null;
  onSheet: (s: RowSheet) => void;
  onMove: (dx: number, dy: number) => void;
  onSetBox: (box: { x: number; y: number; w: number; h: number }) => void;
  onScale: (factor: number) => void;
  onKeepProportions: (on: boolean) => void;
  onCrop: (crop: CropInsets | null) => void;
  onArrange: (a: ArrangeAction) => void;
  onAlign: (edge: AlignEdge) => void;
  onDuplicate: () => void;
  onEdit: () => void;
  onOpenSource: (() => void) | null;
  onRemove: () => void;
}) {
  if (!placement) return null;
  const f = faceInfo(placement, items);
  const name = f.gone ? EDITOR.noLongerAvailable : f.name;
  const where = positionSummary(placement, doc);
  const close = () => onSheet(null);
  const live = announce ? (
    <Text variant="small" tone="secondary" accessibilityLiveRegion="polite" testID="row-announce">
      {announce}
    </Text>
  ) : null;
  const head = (
    <Text variant="small" tone="secondary">
      {where}
    </Text>
  );
  const image = placement.kind === 'item' && isImageKind(f.kind);
  const editable = placement.kind === 'label' || f.kind === 'note' || f.kind === 'colour_swatch';
  return (
    <>
      <BottomSheet visible={sheet === 'actions'} onClose={close} title={name}>
        {head}
        {f.isAi ? <AITag /> : null}
        <View style={styles.buttons}>
          <Button label={EDITOR.move} variant="secondary" onPress={() => onSheet('move')} />
          <Button label={EDITOR.size} variant="secondary" onPress={() => onSheet('size')} />
          {image && !f.gone ? (
            <Button label={EDITOR.crop} variant="secondary" onPress={() => onSheet('crop')} />
          ) : null}
          <Button label={EDITOR.layer} variant="secondary" onPress={() => onSheet('layer')} />
          <Button label={EDITOR.align} variant="secondary" onPress={() => onSheet('align')} />
          <Button
            label={EDITOR.duplicate}
            variant="secondary"
            onPress={onDuplicate}
            disabled={f.gone}
          />
          {editable ? <Button label={EDITOR.edit} variant="secondary" onPress={onEdit} /> : null}
          {onOpenSource ? (
            <Button label={EDITOR.openSource} variant="secondary" onPress={onOpenSource} />
          ) : null}
          <Button label={EDITOR.removeFromPage} variant="destructive" onPress={onRemove} />
        </View>
        {live}
      </BottomSheet>
      <MoveSheet
        visible={sheet === 'move'}
        head={head}
        live={live}
        placement={placement}
        doc={doc}
        onClose={close}
        onMove={onMove}
        onSetBox={onSetBox}
      />
      <SizeSheet
        key={`s-${placement.id}-${Math.round(placement.w)}-${Math.round(placement.h)}`}
        visible={sheet === 'size'}
        head={head}
        live={live}
        placement={placement}
        onClose={close}
        onSetBox={onSetBox}
        onScale={onScale}
        onKeepProportions={onKeepProportions}
      />
      {image ? (
        <CropSheet
          visible={sheet === 'crop'}
          head={head}
          live={live}
          placement={placement}
          aspect={f.aspect}
          onClose={close}
          onCrop={onCrop}
        />
      ) : null}
      <BottomSheet visible={sheet === 'layer'} onClose={close} title={EDITOR.layer}>
        {head}
        <View style={styles.buttons}>
          <Button
            label={EDITOR.bringForward}
            variant="secondary"
            onPress={() => onArrange('forward')}
          />
          <Button
            label={EDITOR.sendBackward}
            variant="secondary"
            onPress={() => onArrange('backward')}
          />
          <Button
            label={EDITOR.bringToFront}
            variant="secondary"
            onPress={() => onArrange('front')}
          />
          <Button label={EDITOR.sendToBack} variant="secondary" onPress={() => onArrange('back')} />
        </View>
        {live}
      </BottomSheet>
      <BottomSheet visible={sheet === 'align'} onClose={close} title={EDITOR.align}>
        {head}
        <View style={styles.buttons}>
          {(
            [
              ['left', EDITOR.alignLeft],
              ['centre', EDITOR.alignCentre],
              ['right', EDITOR.alignRight],
              ['top', EDITOR.alignTop],
              ['middle', EDITOR.alignMiddle],
              ['bottom', EDITOR.alignBottom],
            ] as [AlignEdge, string][]
          ).map(([edge, label]) => (
            <Button key={edge} label={label} variant="secondary" onPress={() => onAlign(edge)} />
          ))}
        </View>
        {live}
      </BottomSheet>
    </>
  );
}

function MoveSheet({
  visible,
  head,
  live,
  placement,
  doc,
  onClose,
  onMove,
  onSetBox,
}: {
  visible: boolean;
  head: React.ReactNode;
  live: React.ReactNode;
  placement: Placement;
  doc: CanvasDoc;
  onClose: () => void;
  onMove: (dx: number, dy: number) => void;
  onSetBox: (box: { x: number; y: number; w: number; h: number }) => void;
}) {
  const [step, setStep] = useState(1);
  const [x, setX] = useState(String(Math.round(placement.x)));
  const [y, setY] = useState(String(Math.round(placement.y)));
  const page = pageSize(doc.orientation);
  const commit = () => {
    const nx = Number(x);
    const ny = Number(y);
    if (Number.isFinite(nx) && Number.isFinite(ny))
      onSetBox({ x: nx, y: ny, w: placement.w, h: placement.h });
  };
  return (
    <BottomSheet visible={visible} onClose={onClose} title={EDITOR.move}>
      {head}
      <View style={styles.pad}>
        <IconButton
          icon={ArrowUp}
          variant="outline"
          label={EDITOR.moveUp}
          onPress={() => onMove(0, -step)}
        />
        <View style={styles.padRow}>
          <IconButton
            icon={ArrowLeft}
            variant="outline"
            label={EDITOR.moveLeft}
            onPress={() => onMove(-step, 0)}
          />
          <IconButton
            icon={ArrowRight}
            variant="outline"
            label={EDITOR.moveRight}
            onPress={() => onMove(step, 0)}
          />
        </View>
        <IconButton
          icon={ArrowDown}
          variant="outline"
          label={EDITOR.moveDown}
          onPress={() => onMove(0, step)}
        />
      </View>
      <View style={styles.chips}>
        <FilterChip
          single
          label={EDITOR.smallStep}
          selected={step === 1}
          onPress={() => setStep(1)}
        />
        <FilterChip
          single
          label={EDITOR.largeStep}
          selected={step === 8}
          onPress={() => setStep(8)}
        />
      </View>
      <View style={styles.fields}>
        <View style={styles.flex}>
          <TextField
            label="X"
            value={x}
            onChangeText={setX}
            keyboardType="number-pad"
            onBlur={commit}
            onSubmitEditing={commit}
          />
        </View>
        <View style={styles.flex}>
          <TextField
            label="Y"
            value={y}
            onChangeText={setY}
            keyboardType="number-pad"
            onBlur={commit}
            onSubmitEditing={commit}
          />
        </View>
      </View>
      <Button
        label={EDITOR.centreOnPage}
        variant="secondary"
        onPress={() =>
          onSetBox({
            x: (page.w - placement.w) / 2,
            y: (page.h - placement.h) / 2,
            w: placement.w,
            h: placement.h,
          })
        }
      />
      {live}
    </BottomSheet>
  );
}

function SizeSheet({
  visible,
  head,
  live,
  placement,
  onClose,
  onSetBox,
  onScale,
  onKeepProportions,
}: {
  visible: boolean;
  head: React.ReactNode;
  live: React.ReactNode;
  placement: Placement;
  onClose: () => void;
  onSetBox: (box: { x: number; y: number; w: number; h: number }) => void;
  onScale: (factor: number) => void;
  onKeepProportions: (on: boolean) => void;
}) {
  const keep = placement.kind === 'item' ? placement.keep_proportions : false;
  const [w, setW] = useState(String(Math.round(placement.w)));
  const [h, setH] = useState(String(Math.round(placement.h)));
  const commit = (which: 'w' | 'h') => {
    const nw = Number(w);
    const nh = Number(h);
    if (!Number.isFinite(nw) || !Number.isFinite(nh) || nw <= 0 || nh <= 0) return;
    const ratio = placement.w / Math.max(placement.h, 1);
    const box =
      keep && which === 'w'
        ? { w: nw, h: nw / ratio }
        : keep && which === 'h'
          ? { w: nh * ratio, h: nh }
          : { w: nw, h: nh };
    onSetBox({ x: placement.x, y: placement.y, ...box });
  };
  return (
    <BottomSheet visible={visible} onClose={onClose} title={EDITOR.size}>
      {head}
      <View style={styles.fields}>
        <View style={styles.flex}>
          <TextField
            label={EDITOR.width}
            value={w}
            onChangeText={setW}
            keyboardType="number-pad"
            onBlur={() => commit('w')}
            onSubmitEditing={() => commit('w')}
          />
        </View>
        <View style={styles.flex}>
          <TextField
            label={EDITOR.height}
            value={h}
            onChangeText={setH}
            keyboardType="number-pad"
            onBlur={() => commit('h')}
            onSubmitEditing={() => commit('h')}
          />
        </View>
      </View>
      {placement.kind === 'item' ? (
        <Switch label={EDITOR.keepProportions} value={keep} onChange={onKeepProportions} />
      ) : null}
      <View style={styles.fields}>
        <View style={styles.flex}>
          <Button label={EDITOR.smaller} variant="secondary" onPress={() => onScale(0.9)} />
        </View>
        <View style={styles.flex}>
          <Button label={EDITOR.larger} variant="secondary" onPress={() => onScale(1.1)} />
        </View>
      </View>
      <Text variant="caption" tone="tertiary">
        {EDITOR.sizeCaption}
      </Text>
      {live}
    </BottomSheet>
  );
}

const ASPECTS: CropAspect[] = ['free', '1:1', '4:5', '3:2', '16:9'];

export function CropSheet({
  visible,
  head,
  live,
  placement,
  aspect,
  onClose,
  onCrop,
}: {
  visible: boolean;
  head: React.ReactNode;
  live: React.ReactNode;
  placement: Placement;
  aspect: number;
  onClose: () => void;
  onCrop: (crop: CropInsets | null) => void;
}) {
  const crop =
    placement.kind === 'item'
      ? (placement.crop ?? { t: 0, r: 0, b: 0, l: 0 })
      : { t: 0, r: 0, b: 0, l: 0 };
  const pct = (v: number) => `${Math.round(v * 100)}`;
  const [vals, setVals] = useState({
    t: pct(crop.t),
    r: pct(crop.r),
    b: pct(crop.b),
    l: pct(crop.l),
  });
  const [chosen, setChosen] = useState<CropAspect>('free');
  const commit = () => {
    const n = (s: string) => Math.max(0, Math.min(90, Number(s) || 0)) / 100;
    onCrop({ t: n(vals.t), r: n(vals.r), b: n(vals.b), l: n(vals.l) });
  };
  const field = (k: 't' | 'r' | 'b' | 'l', label: string) => (
    <View style={styles.flex} key={k}>
      <TextField
        label={label}
        value={vals[k]}
        suffix="%"
        keyboardType="number-pad"
        onChangeText={(v) => setVals((x) => ({ ...x, [k]: v }))}
        onBlur={commit}
        onSubmitEditing={commit}
      />
    </View>
  );
  return (
    <BottomSheet visible={visible} onClose={onClose} title={EDITOR.crop}>
      {head}
      <View style={styles.chips}>
        {ASPECTS.map((a) => (
          <FilterChip
            key={a}
            single
            label={a === 'free' ? EDITOR.cropFree : a}
            selected={chosen === a}
            onPress={() => {
              setChosen(a);
              const v = aspectValue(a);
              if (v !== null) onCrop(cropToAspect(aspect, v));
            }}
          />
        ))}
      </View>
      <View style={styles.fields}>
        {field('t', EDITOR.top)}
        {field('r', EDITOR.right)}
      </View>
      <View style={styles.fields}>
        {field('b', EDITOR.bottom)}
        {field('l', EDITOR.left)}
      </View>
      <Button
        label={EDITOR.reset}
        variant="secondary"
        onPress={() => {
          setChosen('free');
          onCrop(null);
        }}
      />
      <Text variant="caption" tone="tertiary">
        {EDITOR.cropCaption}
      </Text>
      {live}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space[16],
    paddingVertical: space[8],
  },
  buttons: { gap: space[8], paddingTop: space[12] },
  pad: { alignItems: 'center', gap: space[8], paddingVertical: space[12] },
  padRow: { flexDirection: 'row', gap: space[56] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8], paddingVertical: space[8] },
  fields: { flexDirection: 'row', gap: space[12] },
  flex: { flex: 1 },
});
