/*
 * ARD 05: "Your room" at the top of the settings sheet. The room reading (v3) as a short summary and
 * chips that wrap, each with its confidence word ("Clearly visible", "Partly visible", "Guessed"),
 * never a number or a percentage. A chip that can be corrected opens a small sheet of choices that
 * PATCHes the correction; a corrected chip says "Edited by you". Offline, the last reading shows and
 * changes are off with a note. Same words and rules as the web (`@tatva/contracts`).
 *
 * T2-4: a finished v3 reading reads as "What Tatva understands": short groups (room, fixed
 * features, furniture, light, materials, current colours, what Tatva could not tell), each item a
 * chip with its confidence word, built by `understandingGroups` from the stored reading only. The
 * chips that could be corrected before still open the same sheets; the rest are read only.
 */

import {
  READING_CAMERA_HEIGHT_LABELS,
  READING_CONFIDENCE_KEYS,
  READING_FLOOR_MATERIALS,
  READING_FURNITURE_CHOICES,
  READING_ROOM_LABELS,
  READING_SPACE_LABELS,
  READING_WALL_FINISHES,
  RoomType,
  SpaceImpression,
  readingChips,
  readingWord,
  workspaceReadingState,
  type PatchWorkspaceReading,
  type ReadingChip,
  type WorkspaceReading,
} from '@tatva/contracts';
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { radius, size, space } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import { understandingGroups, type UnderstandItem } from './understanding-model';
import { t, type WsKey } from './workspace-copy';
import { WsButton, WsChips, WsSection, WsText, type ChipOption } from './ws-kit';

const capital = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
const NOT_SURE = '_';

export interface ReadingPanelProps {
  reading: WorkspaceReading | null;
  hasPhoto: boolean;
  notSetUp: boolean;
  offline: boolean;
  busy: boolean;
  onRetry: () => void;
  onCancel: () => void;
  onEdit: (patch: PatchWorkspaceReading) => Promise<boolean>;
  onChooseAnother: () => void;
}

/** The words a chip says after its label: "Edited by you", or the confidence word. */
export const chipWord = (chip: ReadingChip) =>
  chip.edited ? t('ws.reading.edited') : t(READING_CONFIDENCE_KEYS[chip.level] as WsKey);

function choicesFor(chip: ReadingChip): {
  field: string;
  value: string;
  options: ChipOption<string>[];
} | null {
  const e = chip.edit;
  if (!e) return null;
  const notSure = { value: NOT_SURE, label: t('ws.reading.not_sure') };
  switch (e.kind) {
    case 'room_type':
      return {
        field: t('ws.reading.field.room_type'),
        value: e.value ?? NOT_SURE,
        options: [
          ...RoomType.options.map((v) => ({ value: v, label: capital(READING_ROOM_LABELS[v]) })),
          notSure,
        ],
      };
    case 'space':
      return {
        field: t('ws.reading.field.space'),
        value: e.value,
        options: SpaceImpression.options.map((v) => ({ value: v, label: READING_SPACE_LABELS[v] })),
      };
    case 'wall':
      return {
        field: t('ws.reading.field.wall_finish'),
        value: e.value ?? NOT_SURE,
        options: [
          ...READING_WALL_FINISHES.map((v) => ({ value: v, label: capital(readingWord(v)) })),
          notSure,
        ],
      };
    case 'floor':
      return {
        field: t('ws.reading.field.floor'),
        value: e.value ?? NOT_SURE,
        options: [
          ...READING_FLOOR_MATERIALS.map((v) => ({ value: v, label: capital(readingWord(v)) })),
          notSure,
        ],
      };
    case 'camera':
      return {
        field: t('ws.reading.field.camera'),
        value: e.value,
        options: (['low', 'eye_level', 'high'] as const).map((v) => ({
          value: v,
          label: capital(READING_CAMERA_HEIGHT_LABELS[v]),
        })),
      };
    default:
      return null;
  }
}

export function patchFor(chip: ReadingChip, picked: string): PatchWorkspaceReading | null {
  const e = chip.edit;
  if (!e) return null;
  const value = picked === NOT_SURE ? null : picked;
  switch (e.kind) {
    case 'room_type':
      return { room_type: value as RoomType | null };
    case 'space':
      return { space_impression: picked as SpaceImpression };
    case 'wall':
      return {
        walls: [{ side: e.side, finish: value as (typeof READING_WALL_FINISHES)[number] | null }],
      };
    case 'floor':
      return { floor: { material: value as (typeof READING_FLOOR_MATERIALS)[number] | null } };
    case 'camera':
      return { camera: { height: picked as 'low' | 'eye_level' | 'high' } };
    case 'furniture':
      return { furniture: { add: [], remove: [e.category] } };
  }
}

/** The small sheet a chip opens: its choices, or "Not in my room" for furniture. */
function EditSheet({
  chip,
  busy,
  onClose,
  onEdit,
}: {
  chip: ReadingChip;
  busy: boolean;
  onClose: () => void;
  onEdit: (patch: PatchWorkspaceReading) => Promise<boolean>;
}) {
  const choices = choicesFor(chip);
  const [failed, setFailed] = useState(false);
  const save = async (value: string) => {
    const patch = patchFor(chip, value);
    if (!patch) return;
    const ok = await onEdit(patch);
    setFailed(!ok);
    if (ok) onClose();
  };
  return (
    <Modal transparent animationType="slide" visible onRequestClose={onClose}>
      <Pressable
        style={st.scrim}
        accessibilityRole="button"
        accessibilityLabel={t('ws.reading.cancel_edit')}
        onPress={onClose}
      />
      <View style={st.sheet} testID="reading-editor">
        <WsText variant="label" header>
          {chip.label}
        </WsText>
        {choices ? (
          <WsChips
            label={choices.field}
            options={choices.options}
            value={choices.value}
            disabled={busy}
            onChange={(v) => void save(v)}
            testID="reading-editor-choices"
          />
        ) : (
          <WsButton
            label={t('ws.reading.remove_furniture')}
            variant="secondary"
            small
            disabled={busy}
            onPress={() => void save('')}
          />
        )}
        {failed ? (
          <WsText variant="small" tone="danger">
            {t('ws.reading.edit_failed')}
          </WsText>
        ) : null}
        <WsButton label={t('ws.reading.cancel_edit')} variant="tertiary" small onPress={onClose} />
      </View>
    </Modal>
  );
}

function AddFurnitureSheet({
  have,
  busy,
  onClose,
  onEdit,
}: {
  have: readonly string[];
  busy: boolean;
  onClose: () => void;
  onEdit: (patch: PatchWorkspaceReading) => Promise<boolean>;
}) {
  const options = READING_FURNITURE_CHOICES.filter((f) => !have.includes(f)).map((f) => ({
    value: f,
    label: capital(readingWord(f)),
  }));
  return (
    <Modal transparent animationType="slide" visible onRequestClose={onClose}>
      <Pressable
        style={st.scrim}
        accessibilityRole="button"
        accessibilityLabel={t('ws.reading.cancel_edit')}
        onPress={onClose}
      />
      <View style={st.sheet} testID="reading-add-furniture">
        <WsText variant="label" header>
          {t('ws.reading.add_furniture')}
        </WsText>
        <WsChips
          label={t('ws.reading.add_furniture')}
          options={options}
          value=""
          disabled={busy}
          onChange={(v) =>
            void onEdit({ furniture: { add: [v], remove: [] } }).then((ok) => ok && onClose())
          }
        />
        <WsButton label={t('ws.reading.cancel_edit')} variant="tertiary" small onPress={onClose} />
      </View>
    </Modal>
  );
}

export function ReadingPanel({
  reading,
  hasPhoto,
  notSetUp,
  offline,
  busy,
  onRetry,
  onCancel,
  onEdit,
  onChooseAnother,
}: ReadingPanelProps) {
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const state = workspaceReadingState(reading);
  const chips = reading?.v3 ? readingChips(reading.v3, reading.edits) : [];
  const readOnly = offline;
  const understood = hasPhoto && !!reading?.v3 && (state === 'done' || state === 'partly_read');
  const retry =
    reading?.can_retry && !offline ? (
      <WsButton
        label={t('ws.reading.retry')}
        variant="secondary"
        small
        disabled={busy}
        onPress={onRetry}
        testID="reading-retry"
      />
    ) : null;

  let body: React.ReactNode;
  if (!hasPhoto) {
    body = (
      <WsText variant="small" tone="secondary">
        {t('ws.gen.need_photo')}
      </WsText>
    );
  } else if (notSetUp && (!reading || state === 'failed')) {
    body = (
      <WsText variant="small" tone="secondary" testID="reading-not-set-up">
        {t('ws.reading.not_set_up')}
      </WsText>
    );
  } else if (state === 'not_started' || state === 'reading') {
    body = (
      <>
        <WsText variant="small" tone="secondary" live>
          {t('ws.reading.reading')}
        </WsText>
        <View
          style={st.chips}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {[0, 1, 2].map((i) => (
            <View key={i} style={st.placeholder} />
          ))}
        </View>
        {state === 'reading' && !offline ? (
          <WsButton label={t('ws.reading.cancel')} variant="tertiary" small onPress={onCancel} />
        ) : null}
      </>
    );
  } else if (state === 'refused') {
    body = (
      <>
        <WsText variant="small" tone="secondary">
          {t(`ws.err.ai_photo_refused_${reading!.refusal}` as WsKey)}
        </WsText>
        <WsButton
          label={t('ws.reading.choose_another')}
          variant="secondary"
          small
          onPress={onChooseAnother}
        />
      </>
    );
  } else if (state === 'failed') {
    body = (
      <>
        <WsText variant="small" tone="secondary">
          {t('ws.reading.failed')}
        </WsText>
        {reading!.use_returned ? (
          <WsText variant="small" tone="secondary">
            {t('ws.reading.failed_returned')}
          </WsText>
        ) : null}
        {retry}
      </>
    );
  } else if (!reading!.v3) {
    body = (
      <>
        <WsText variant="small" tone="secondary">
          {t('ws.reading.older')}
        </WsText>
        {retry}
      </>
    );
  } else {
    const furniture = reading!.v3.furniture.map((f) => f.category);
    const editingChip = editing ? chips.find((x) => x.id === editing) : undefined;
    const item = (it: UnderstandItem) => {
      const word = it.chip ? chipWord(it.chip) : t(READING_CONFIDENCE_KEYS[it.level] as WsKey);
      const label = t('ws.reading.chip_label', { label: it.label, word: word.toLowerCase() });
      const can = !!it.chip?.edit && !readOnly;
      return (
        <Pressable
          key={it.id}
          testID={`reading-chip-${it.id}`}
          accessibilityRole={can ? 'button' : 'text'}
          accessibilityLabel={label}
          disabled={!can}
          onPress={() => setEditing(it.id)}
          style={[st.chip, it.level === 'low' && !it.edited && st.chipLow]}
        >
          <WsText variant="label">{it.label}</WsText>
          <WsText variant="caption" tone="secondary">
            {word}
          </WsText>
        </Pressable>
      );
    };
    // T2-4: the reading in short groups ("What Tatva understands"), each line from the reading.
    body = (
      <>
        <WsText variant="small" tone="secondary">
          {t('ws.understand.help')}
        </WsText>
        {state === 'partly_read' ? (
          <WsText variant="small" tone="secondary">
            {t('ws.reading.partly')}
          </WsText>
        ) : null}
        <View style={st.groups} testID="reading-chips">
          {understandingGroups(reading!).map((g) => (
            <View key={g.id} style={st.group} testID={`understand-${g.id}`}>
              <WsText variant="label" header>
                {t(`ws.understand.group.${g.id}` as WsKey)}
              </WsText>
              {g.items.length ? <View style={st.chips}>{g.items.map(item)}</View> : null}
              {g.notes.map((n) => (
                <WsText key={n} variant="small" tone="secondary">
                  {n}
                </WsText>
              ))}
            </View>
          ))}
        </View>
        {!readOnly ? (
          <WsButton
            label={t('ws.reading.add_furniture')}
            variant="tertiary"
            small
            disabled={busy}
            onPress={() => setAdding(true)}
          />
        ) : (
          <WsText variant="small" tone="secondary" testID="reading-offline">
            {t('ws.reading.offline')}
          </WsText>
        )}
        {retry}
        {editingChip ? (
          <EditSheet
            chip={editingChip}
            busy={busy}
            onClose={() => setEditing(null)}
            onEdit={onEdit}
          />
        ) : null}
        {adding ? (
          <AddFurnitureSheet
            have={furniture}
            busy={busy}
            onClose={() => setAdding(false)}
            onEdit={onEdit}
          />
        ) : null}
      </>
    );
  }

  return (
    <View testID="reading-panel">
      <WsSection title={t(understood ? 'ws.understand.title' : 'ws.reading.title')}>
        {body}
      </WsSection>
    </View>
  );
}

const st = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  chip: {
    minHeight: size.target,
    justifyContent: 'center',
    paddingHorizontal: size.chipPadX,
    paddingVertical: space[4],
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: c.borderControl,
    backgroundColor: c.surfaceCard,
  },
  // Guessed (low confidence): a dashed outline, so the word is not the only signal.
  chipLow: { borderStyle: 'dashed' },
  placeholder: {
    width: size.target * 2,
    minHeight: size.target,
    borderRadius: radius.ctl,
    backgroundColor: c.bgSunken,
  },
  groups: { gap: space[16] },
  group: { gap: space[8] },
  scrim: { flex: 1, backgroundColor: c.scrim },
  sheet: {
    gap: space[12],
    padding: space[16],
    paddingBottom: space[32],
    borderTopLeftRadius: radius.tile,
    borderTopRightRadius: radius.tile,
    backgroundColor: c.bgPage,
  },
});
