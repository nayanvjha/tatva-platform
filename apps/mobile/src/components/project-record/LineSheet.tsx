import {
  LINE_LABEL_MAX,
  LINE_QUANTITY_MAX,
  LINE_RATE_MAX_PAISE,
  LINE_ROOM_MAX,
  LineKind,
  QuotationUnit,
  estimateLineAmount,
  type EstimateLineInput,
  type LineSpec,
} from '@tatva/contracts';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { BottomSheet } from '@/components/Overlays';
import { Select } from '@/components/Select';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { paiseFrom, qtyFrom } from '@/lib/pro-tools';
import { inr, unitLabel } from '@/lib/project-record';
import { space } from '@/theme';
import { EDITOR } from './copy';

const WHOLE_JOB = '';
const NEW_ROOM = '__new__';

/** "600 x 560 x 2100" as up to three sizes in mm; null when it does not read as sizes. */
export function sizesFrom(text: string): number[] | null {
  const t = text.trim();
  if (!t) return [];
  const parts = t.split(/\s*[xX×*]\s*/);
  if (parts.length > 3) return null;
  const out: number[] = [];
  for (const p of parts) {
    if (!/^\d{1,6}$/.test(p)) return null;
    const n = Number(p);
    if (n < 1 || n > 100_000) return null;
    out.push(n);
  }
  return out;
}

const rupeesText = (paise: number) =>
  paise > 0 ? (paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '';

/**
 * PR-11 "Add line" (sheet): what it is, room and kind, quantity (two decimals: the kit Stepper takes whole
 * numbers only, so this is a decimal field, D-PR1-45), the quotation units, the rate in rupees (stored as
 * whole paise) with the amount beside it, and the optional size and finish. A line may be saved with no
 * rate; Send then names it. Editing keeps the line's key, source and design material.
 */
export function LineSheet({
  visible,
  initial,
  rooms,
  onSave,
  onRemove,
  onClose,
}: {
  visible: boolean;
  initial: EstimateLineInput | null;
  rooms: string[];
  onSave: (line: EstimateLineInput) => void;
  onRemove?: () => void;
  onClose: () => void;
}) {
  // The host mounts the sheet fresh for each line, so the fields start from `initial` (no reset effect).
  const l = initial;
  const [label, setLabel] = useState(l?.label ?? '');
  const [room, setRoom] = useState(l ? (l.room ?? WHOLE_JOB) : (rooms[0] ?? WHOLE_JOB));
  const [newRoom, setNewRoom] = useState('');
  const [kind, setKind] = useState<LineKind>(l?.kind ?? 'item');
  const [qty, setQty] = useState(l ? String(l.quantity) : '1');
  const [unit, setUnit] = useState<QuotationUnit>(l?.unit ?? 'nos');
  const [rate, setRate] = useState(l ? rupeesText(l.rate_paise) : '');
  const [sizes, setSizes] = useState(
    [l?.spec?.width_mm, l?.spec?.depth_mm, l?.spec?.height_mm]
      .filter((n): n is number => typeof n === 'number')
      .join(' x '),
  );
  const [finish, setFinish] = useState(l?.spec?.finish ?? '');
  const [note, setNote] = useState(l?.spec?.note ?? '');
  const [tried, setTried] = useState(false);

  const quantity = qtyFrom(qty);
  const qtyOk = quantity !== null && quantity > 0 && quantity <= LINE_QUANTITY_MAX;
  const ratePaise = rate.trim() ? paiseFrom(rate) : 0;
  const rateOk = ratePaise !== null && ratePaise <= LINE_RATE_MAX_PAISE;
  const parsedSizes = sizesFrom(sizes);
  const roomName = room === NEW_ROOM ? newRoom.trim() : room;
  const labelOk = label.trim().length > 0;
  const ok =
    labelOk && qtyOk && rateOk && parsedSizes !== null && (room !== NEW_ROOM || !!roomName);
  const amount =
    qtyOk && rateOk && ratePaise > 0
      ? estimateLineAmount({ quantity: quantity, rate_paise: ratePaise })
      : null;

  const save = () => {
    setTried(true);
    if (!ok) return;
    const [w, dp, h] = parsedSizes;
    const base: LineSpec = initial?.spec ?? {};
    const spec: LineSpec = {
      ...(base.material_id ? { material_id: base.material_id } : {}),
      ...(base.material_label ? { material_label: base.material_label } : {}),
      ...(w ? { width_mm: w } : {}),
      ...(dp ? { depth_mm: dp } : {}),
      ...(h ? { height_mm: h } : {}),
      ...(finish.trim() ? { finish: finish.trim() } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    };
    onSave({
      ...(initial?.line_key ? { line_key: initial.line_key } : {}),
      room: roomName ? roomName.slice(0, LINE_ROOM_MAX) : null,
      kind,
      label: label.trim(),
      quantity: quantity,
      unit,
      rate_paise: ratePaise,
      spec: Object.keys(spec).length > 0 ? spec : null,
      source: initial?.source ?? null,
    });
  };

  const roomOptions = [
    ...rooms.map((r) => ({ value: r, label: r })),
    { value: WHOLE_JOB, label: EDITOR.lineRoomNone },
    { value: NEW_ROOM, label: EDITOR.lineRoomNew },
  ];

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={initial ? EDITOR.editLine : EDITOR.addLine}
      footer={
        <View style={styles.foot}>
          <Button
            label={initial ? EDITOR.lineSave : EDITOR.addLine}
            onPress={save}
            testID="line-save"
          />
          {onRemove ? (
            <Button label={EDITOR.removeLine} variant="destructive" onPress={onRemove} />
          ) : null}
        </View>
      }
    >
      <View style={styles.body} testID="line-sheet">
        {initial?.source?.kind === 'plan' ? (
          <Text variant="caption" tone="secondary" testID="line-from-plan">
            {EDITOR.fromPlan(initial.source.plan_version)}
          </Text>
        ) : null}
        <TextField
          label={EDITOR.lineLabel}
          value={label}
          onChangeText={setLabel}
          maxLength={LINE_LABEL_MAX}
          showCounter
          error={tried && !labelOk ? EDITOR.lineLabelNeeded : null}
          testID="line-label"
        />
        <View style={styles.pair}>
          <View style={styles.half}>
            <Select label={EDITOR.lineRoom} value={room} options={roomOptions} onChange={setRoom} />
          </View>
          <View style={styles.half}>
            <Select
              label={EDITOR.lineKind}
              value={kind}
              options={LineKind.options.map((k) => ({ value: k, label: EDITOR.kinds[k] }))}
              onChange={(v) => setKind(v as LineKind)}
            />
          </View>
        </View>
        {room === NEW_ROOM ? (
          <TextField
            label={EDITOR.lineRoomName}
            value={newRoom}
            onChangeText={setNewRoom}
            maxLength={LINE_ROOM_MAX}
            testID="line-room-name"
          />
        ) : null}
        <View style={styles.pair}>
          <View style={styles.half}>
            <TextField
              label={EDITOR.lineQty}
              value={qty}
              onChangeText={setQty}
              keyboardType="decimal-pad"
              helper={EDITOR.lineQtyHelp}
              error={tried && !qtyOk ? EDITOR.lineQtyError : null}
              testID="line-qty"
            />
          </View>
          <View style={styles.half}>
            <Select
              label={EDITOR.lineUnit}
              value={unit}
              options={QuotationUnit.options.map((u) => ({ value: u, label: unitLabel(u) }))}
              onChange={(v) => setUnit(v as QuotationUnit)}
            />
          </View>
        </View>
        <TextField
          label={EDITOR.lineRate}
          value={rate}
          onChangeText={setRate}
          keyboardType="decimal-pad"
          prefix={<Text variant="bodyLg">₹</Text>}
          helper={amount !== null ? EDITOR.lineRateHelp(inr(amount)) : undefined}
          error={tried && !rateOk ? EDITOR.lineRateError : null}
          testID="line-rate"
        />
        <TextField
          label={EDITOR.lineSize}
          value={sizes}
          onChangeText={setSizes}
          placeholder={EDITOR.lineSizeHint}
          error={tried && parsedSizes === null ? EDITOR.lineSizeError : null}
          testID="line-size"
        />
        <TextField
          label={EDITOR.lineFinish}
          value={finish}
          onChangeText={setFinish}
          maxLength={120}
          testID="line-finish"
        />
        <TextField
          label={EDITOR.lineNote}
          value={note}
          onChangeText={setNote}
          maxLength={280}
          testID="line-note"
        />
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space[16] },
  foot: { gap: space[8] },
  pair: { flexDirection: 'row', gap: space[12] },
  half: { flex: 1, minWidth: 0 },
});
