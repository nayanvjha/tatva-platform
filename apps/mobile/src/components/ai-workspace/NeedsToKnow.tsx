/*
 * T2-4: "What Tatva needs to know", under "What Tatva understands" once the room reading is done.
 * Only the questions still open are asked, each optional and one tap, and each writes to a setting
 * that already exists (no new field, no server change):
 * - the room's use (only when no room type is chosen and the reading is not sure): `room_type`;
 * - how much should change: What stays (`preservation`, through `withPreservation`);
 * - what must stay exactly: one plain sentence in the describe words ("Keep the sofa as they
 *   are."), replaced, never doubled, and only when it fits the stored limit;
 * - a rough budget: the RR-8 band, saved through the room options route (asked only once that
 *   route answered with no band).
 * Which questions show is decided once when the section appears, so a tapped answer stays on
 * screen and a mis-tap can be changed.
 */

import type {
  PreservationMode,
  WorkspaceBudgetBand,
  WorkspaceReading,
  WorkspaceRoomTypeItem,
  WorkspaceSettings,
} from '@tatva/contracts';
import { readingWord } from '@tatva/contracts';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Icon } from '@tatva/icons/native';
import { Text } from '@/components/Text';
import { radius, size, space } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import { roomChoices } from './RoomTypePicker';
import {
  keepChoices,
  keptInPrompt,
  openQuestions,
  withKeepSentence,
  type NeedQuestion,
} from './understanding-model';
import { t, type WsKey } from './workspace-copy';
import { withPreservation } from './workspace-model';
import { WsChips, WsSection, WsText, type ChipOption } from './ws-kit';

const capital = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
const MODES: readonly PreservationMode[] = ['strict', 'flexible', 'conceptual'];
const BANDS: readonly WorkspaceBudgetBand[] = ['simple', 'mid', 'premium'];

export interface NeedsToKnowProps {
  draft: WorkspaceSettings;
  onChange: (next: WorkspaceSettings) => void;
  reading: WorkspaceReading;
  roomTypes: readonly WorkspaceRoomTypeItem[];
  prompt: string;
  promptMax: number;
  /** Writes new describe words (the panel's own path, so the counter and save stay the same). */
  setPrompt: (text: string) => void;
  budget?: {
    value: WorkspaceBudgetBand | null;
    onChange: (next: WorkspaceBudgetBand | null) => void;
  };
  disabled: boolean;
}

export function NeedsToKnow({
  draft,
  onChange,
  reading,
  roomTypes,
  prompt,
  promptMax,
  setPrompt,
  budget,
  disabled,
}: NeedsToKnowProps) {
  // Decided once (budget once the room options are known), so answers do not make rows vanish.
  const [open, setOpen] = useState<NeedQuestion[]>(() =>
    openQuestions({ draft, reading, prompt, budget: undefined }),
  );
  const [budgetDecided, setBudgetDecided] = useState(false);
  // The budget is decided the first time the room options are known (adjusted while rendering).
  if (!budgetDecided && budget) {
    setBudgetDecided(true);
    if (budget.value === null) setOpen((q) => (q.includes('budget') ? q : [...q, 'budget']));
  }
  const [full, setFull] = useState(false);

  const choices = keepChoices(reading);
  // Derived from the words, never stored apart, so a tick always means the sentence is there.
  const kept = keptInPrompt(prompt, choices);
  const toggleKeep = (slug: string) => {
    const next = kept.includes(slug) ? kept.filter((s) => s !== slug) : [...kept, slug];
    const words = withKeepSentence(prompt, next, promptMax);
    if (words === null) {
      setFull(true);
      return;
    }
    setFull(false);
    setPrompt(words);
  };

  const rows: React.ReactNode[] = [];
  if (open.includes('use')) {
    const options = roomChoices(roomTypes).filter((o) => o.value !== 'auto');
    rows.push(
      <View key="use" style={st.row} testID="need-use">
        <WsText variant="label">{t('ws.need.use_q')}</WsText>
        <WsChips
          label={t('ws.need.use_q')}
          options={options}
          value={draft.room_type && draft.room_type !== 'auto' ? draft.room_type : ''}
          disabled={disabled}
          onChange={(v) => onChange({ ...draft, room_type: v as WorkspaceSettings['room_type'] })}
        />
      </View>,
    );
  }
  if (open.includes('change')) {
    const options: ChipOption<PreservationMode>[] = MODES.map((m) => ({
      value: m,
      label: t(`ws.need.change.${m}` as WsKey),
    }));
    rows.push(
      <View key="change" style={st.row} testID="need-change">
        <WsText variant="label">{t('ws.need.change_q')}</WsText>
        <WsChips
          label={t('ws.need.change_q')}
          options={options}
          value={(draft.preservation ?? '') as PreservationMode}
          disabled={disabled}
          onChange={(m) => onChange(withPreservation(draft, m))}
        />
        <WsText variant="small" tone="secondary">
          {draft.preservation
            ? t(`ws.stays.${draft.preservation}_help` as WsKey)
            : t('ws.need.change_skip')}
        </WsText>
      </View>,
    );
  }
  if (open.includes('keep')) {
    rows.push(
      <View key="keep" style={st.row} testID="need-keep">
        <WsText variant="label">{t('ws.need.keep_q')}</WsText>
        <View style={st.chips} accessibilityLabel={t('ws.need.keep_q')}>
          {choices.map((slug) => {
            const on = kept.includes(slug);
            const label = capital(readingWord(slug));
            return (
              <Pressable
                key={slug}
                testID={`need-keep-${slug}`}
                accessibilityRole="checkbox"
                accessibilityLabel={label}
                accessibilityState={{ checked: on, disabled }}
                onPress={disabled ? undefined : () => toggleKeep(slug)}
                style={[st.chip, on && st.chipOn, disabled && st.chipOff]}
              >
                {on ? <Icon name="check" size={size.iconSm} color={c.selectedText} /> : null}
                <Text
                  variant="label"
                  style={{
                    color: disabled ? c.textDisabled : on ? c.selectedText : c.textPrimary,
                  }}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <WsText variant="small" tone={full ? 'danger' : 'secondary'} live={full}>
          {full ? t('ws.need.keep_full') : t('ws.need.keep_help')}
        </WsText>
      </View>,
    );
  }
  if (open.includes('budget') && budget) {
    const options: ChipOption<WorkspaceBudgetBand>[] = BANDS.map((b) => ({
      value: b,
      label: t(`ws.budget.${b}` as WsKey),
    }));
    rows.push(
      <View key="budget" style={st.row} testID="need-budget">
        <WsText variant="label">{t('ws.need.budget_q')}</WsText>
        <WsChips
          label={t('ws.need.budget_q')}
          options={options}
          value={(budget.value ?? '') as WorkspaceBudgetBand}
          disabled={disabled}
          onChange={(b) => budget.onChange(b)}
        />
        <WsText variant="small" tone="secondary">
          {t('ws.budget.help')}
        </WsText>
      </View>,
    );
  }

  return (
    <View testID="ws-needs">
      <WsSection title={t('ws.need.title')}>
        <WsText variant="small" tone="secondary">
          {rows.length ? t('ws.need.help') : t('ws.need.none')}
        </WsText>
        {rows}
      </WsSection>
    </View>
  );
}

const st = StyleSheet.create({
  row: { gap: space[8] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  chip: {
    minHeight: size.target,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[4],
    paddingHorizontal: size.chipPadX,
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: c.borderControl,
    backgroundColor: c.surfaceCard,
  },
  chipOn: { backgroundColor: c.selectedBg, borderColor: c.borderSelected },
  chipOff: { opacity: 0.6 },
});
