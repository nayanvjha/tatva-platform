/*
 * 02-SCREEN-SPECS.md section 3 "Settings panel" on the phone (the sheet content): Photo, Room type,
 * Style, Describe, What stays and the folded Fine-tune group, every control bound to
 * `WorkspaceSettings` with the same set and rules as the web panel (04A): room types and styles from
 * the public routes, "What stays" (Strict resets a manual camera), the describe box with its counter
 * to the stored limit, "N changed" and "Reset to Auto", the camera plan and section pickers drawn
 * with react-native-svg in gold on green, concepts 1 to the stored maximum (fixed at 1 while
 * `redesign_variations` is not on), and Seed only when the payload says the image service applies
 * seeds. ARD 06: "Improve" under the describe box when the host passes `improve` (the project says
 * `prompt_assist` and the device is online), with one level of Undo. ARD 07: the style cards
 * (`StylePicker`) and the wrapping room type list (`RoomTypePicker`), and in Fine-tune "What Tatva
 * remembers for this room" (when the host passes `memory`) and the optional Vastu switch and panel.
 * ARD 08: the reference slots after Fine-tune when the host passes `references` (the project's
 * `references_state` is not `off`). No control without an effect.
 *
 * RR-3 layout ("Upload, describe, generate"): first the large "What would you like to change about
 * this room?" box with eight idea chips that fill it, then one plain line for the room type and
 * style ("Living room, style chosen from your words. Change") that opens the two pickers, then the
 * photo, then ONE folded "More options" holding the host's extras (reading, approximate room), What
 * stays, Fine-tune (concepts and seed included), Preferences, Vastu and Inspiration. Nothing was
 * removed and the defaults are the same (What stays is Strict); the request body is unchanged.
 *
 * T2-4: once the room reading is done the host passes it as `understanding`; it shows after the
 * photo ("What Tatva understands") with `NeedsToKnow` under it, before Generate.
 */

import { Icon } from '@tatva/icons/native';
import type {
  CameraChoice,
  CameraDirection,
  CameraHeight,
  CameraLens,
  PreservationMode,
  WorkspacePreferences,
  WorkspaceReading,
  WorkspaceRoomTypeItem,
  WorkspaceBudgetBand,
  WorkspaceSettings,
  WorkspaceVastu,
} from '@tatva/contracts';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, TextInput, View } from 'react-native';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';
import type { StyleLoad } from '@/lib/workspace';
import { radius, size, space, typography } from '@/theme';
import { workspaceAccent, workspaceColor as c } from '@/theme/workspace';
import { PreferencesSection, VastuSection, type VastuFacingControl } from './DesignMemory';
import { NeedsToKnow } from './NeedsToKnow';
import { RoomTypePicker, roomChoices } from './RoomTypePicker';
import { StylePicker } from './StylePicker';
import { t, type WsKey } from './workspace-copy';
import {
  ASK_IDEAS,
  assumptionLine,
  effectiveConcepts,
  overrideCount,
  parseSeed,
  promptProblem,
  resetFineTune,
  withPreservation,
} from './workspace-model';
import { WsButton, WsChips, WsSection, WsSegmented, WsText, type ChipOption } from './ws-kit';

const AUTO = 'auto';
/** RR-8: "Not set" in the budget band row. */
const NO_BAND = 'none';
const budgetChoices = (): ChipOption<WorkspaceBudgetBand | typeof NO_BAND>[] => [
  { value: NO_BAND, label: t('ws.budget.none') },
  { value: 'simple', label: t('ws.budget.simple') },
  { value: 'mid', label: t('ws.budget.mid') },
  { value: 'premium', label: t('ws.budget.premium') },
];
const auto = () => t('ws.settings.auto');

const opts = <T extends string>(prefix: string, values: readonly T[]): ChipOption<T | 'auto'>[] => [
  { value: AUTO, label: auto() },
  ...values.map((v) => ({ value: v, label: t(`${prefix}.${v}` as WsKey) })),
];

export const TIME = opts('ws.fine.time', [
  'morning',
  'daylight',
  'golden_hour',
  'evening',
  'night',
] as const);
export const LIGHTS = opts('ws.fine.lights', ['off', 'warm', 'mixed'] as const);
export const FURNISHING = opts('ws.fine.furnishing', [
  'empty',
  'minimal',
  'moderate',
  'full',
] as const);
export const PLANTS = opts('ws.fine.plants', ['none', 'some', 'lush'] as const);
export const DECOR = opts('ws.fine.decor', ['none', 'styled'] as const);
/** Floor and Walls: Auto is null in the settings (the chip value 'auto' stands for it). */
export const FLOOR = opts('ws.fine.floor', [
  'keep',
  'vitrified_tile',
  'marble',
  'wood',
  'terrazzo',
  'stone',
  'polished_concrete',
] as const);
export const WALLS = opts('ws.fine.walls', [
  'keep',
  'paint',
  'wallpaper',
  'wood_panelling',
  'textured_plaster',
  'stone_cladding',
] as const);
export const MOOD = opts('ws.fine.mood', [
  'warm_neutrals',
  'cool_neutrals',
  'earthy',
  'light_airy',
  'deep_moody',
  'bold_accents',
] as const);
const DIRECTIONS: readonly CameraDirection[] = [
  'front',
  'corner_left',
  'corner_right',
  'left',
  'right',
  'back',
];
const HEIGHTS: readonly CameraHeight[] = ['low', 'eye', 'high', 'top'];
const LENSES: readonly CameraLens[] = ['wide', 'normal', 'close'];
const MANUAL_DEFAULT: CameraChoice = {
  mode: 'manual',
  direction: 'front',
  height: 'eye',
  lens: 'normal',
};

export { roomChoices };

const stays = (): ChipOption<PreservationMode>[] => [
  { value: 'strict', label: t('ws.stays.strict') },
  { value: 'flexible', label: t('ws.stays.flexible') },
  { value: 'conceptual', label: t('ws.stays.conceptual') },
];

function Help({ children }: { children: ReactNode }) {
  return (
    <WsText variant="small" tone="secondary">
      {children}
    </WsText>
  );
}

/**
 * ARD 06: what an "Improve" press answered: the new words, a failure the describe box reports
 * (`ws.describe.improve_error`), or a quiet stop (consent was not given).
 */
export type ImproveResult = { ok: true; prompt: string } | { ok: false; quiet: boolean };
export type ImproveFn = (prompt: string, signal: AbortSignal) => Promise<ImproveResult>;

function FineRow<T extends string>({
  title,
  help,
  choices,
  value,
  onChange,
  disabled,
}: {
  title: string;
  help: string;
  choices: readonly ChipOption<T>[];
  value: T;
  onChange: (v: T) => void;
  disabled: boolean;
}) {
  return (
    <View style={k.fineRow}>
      <WsText variant="label">{title}</WsText>
      <WsChips
        label={title}
        options={choices}
        value={value}
        onChange={onChange}
        disabled={disabled}
      />
      {value === AUTO ? <Help>{help}</Help> : null}
    </View>
  );
}

export function SettingsPanel({
  draft,
  onChange,
  roomTypes,
  styleLoad,
  cap,
  promptMax,
  seedShown,
  disabled,
  photo,
  onPromptFocus,
  improve,
  readingDone = false,
  memory,
  vastu,
  references,
  reading,
  more,
  understanding,
  startOpen = false,
  budget,
  vastuFacing,
}: {
  /**
   * RR-8: the optional budget band in More options (words only, no amounts), saved through the
   * room options route; omitted before the project exists (hidden).
   */
  budget?: {
    value: WorkspaceBudgetBand | null;
    onChange: (next: WorkspaceBudgetBand | null) => void;
  };
  /** RR-8: "Which way does this wall face?" in the Vastu panel; omitted: today's panel. */
  vastuFacing?: VastuFacingControl;
  draft: WorkspaceSettings;
  onChange: (next: WorkspaceSettings) => void;
  roomTypes: readonly WorkspaceRoomTypeItem[];
  styleLoad: StyleLoad;
  cap: number;
  promptMax: number;
  seedShown: boolean;
  /** Offline (or the read-only copy): the controls read but do not change. */
  disabled: boolean;
  photo: ReactNode;
  /** The describe box took focus (the sheet opens to full above the keyboard). */
  onPromptFocus?: () => void;
  /** ARD 06: "Improve" the describe box words; omitted when it cannot run (hidden). */
  improve?: ImproveFn;
  /** ARD 07: the room reading is done (Auto's style line says it uses what was seen). */
  readingDone?: boolean;
  /**
   * ARD 07: what Tatva remembers (`project.settings.preferences`, server-owned) and the explicit
   * edit; omitted before the project exists (the section is hidden).
   */
  memory?: {
    preferences: WorkspacePreferences | null | undefined;
    onChange: (next: WorkspacePreferences) => void;
  };
  /** ARD 07: `project.vastu`, the panel shown while the switch is on (omitted: switch only). */
  vastu?: WorkspaceVastu | null;
  /**
   * ARD 08: the "Inspiration (optional)" section (`ReferenceSlots`), placed after Fine-tune where
   * prompt 02 reserved it; omitted while `references_state` is `off` (not rendered).
   */
  references?: ReactNode;
  /** RR-3: the project's room reading, for the room words in the assumption line. */
  reading?: WorkspaceReading | null;
  /** RR-3: extra pieces shown first inside "More options" (the reading panel, the approximate room). */
  more?: ReactNode;
  /**
   * T2-4: the finished reading as "What Tatva understands" (the host's reading panel), shown in
   * the open after the photo with "What Tatva needs to know" under it. Omitted until a v3 reading
   * is done; the host then keeps the reading panel inside "More options" as before.
   */
  understanding?: ReactNode;
  /** RR-3: start with "More options" and the room and style pickers open (tests and tablets). */
  startOpen?: boolean;
}) {
  const [fineOpen, setFineOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(startOpen);
  // Once opened, "More options" stays mounted while folded, so an inspiration upload or a typed
  // seed is not lost when the member folds it again.
  const [moreSeen, setMoreSeen] = useState(startOpen);
  const [assumeOpen, setAssumeOpen] = useState(startOpen);
  const [prompt, setPrompt] = useState(draft.prompt ?? '');
  const [improving, setImproving] = useState(false);
  const [improveError, setImproveError] = useState(false);
  /** The words before the last Improve (one level of Undo), or null. */
  const [undoText, setUndoText] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const [seedText, setSeedText] = useState(
    draft.seed === undefined || draft.seed === null ? '' : String(draft.seed),
  );
  const set = (patch: Partial<WorkspaceSettings>) => onChange({ ...draft, ...patch });
  const preservation = draft.preservation ?? 'strict';
  const camera = draft.camera ?? { mode: 'auto' };
  const changed = overrideCount(draft, cap, seedShown);
  const problem = promptProblem(prompt, promptMax);
  const seed = parseSeed(seedText);
  const nearLimit = prompt.length >= Math.floor(promptMax * 0.9);

  const styleName = (slug: string) =>
    styleLoad.items.find((st) => st.slug === slug)?.display_name ?? slug.replace(/-/g, ' ');
  // RR-3: the plain line in place of the two pickers; it describes the settings, never fills them.
  const assumed = assumptionLine(draft, {
    room: (v) => roomChoices(roomTypes).find((o) => o.value === v)?.label ?? null,
    style: (id) => styleLoad.items.find((st) => st.id === id)?.display_name ?? null,
    reading,
  });
  const moreChanged =
    changed + (preservation === 'strict' ? 0 : 1) + (draft.vastu === 'on' ? 1 : 0);

  const applyPrompt = (text: string) => {
    const capped = text.slice(0, promptMax);
    setPrompt(capped);
    // Words with markup are not saved (the API refuses `<` and `>`); the field says so.
    if (promptProblem(capped, promptMax) === null) set({ prompt: capped });
  };
  const onPrompt = (text: string) => {
    // Typing after an Improve keeps the new words; Undo would throw the typing away, so it goes.
    setUndoText(null);
    setImproveError(false);
    applyPrompt(text);
  };

  const runImprove = async () => {
    if (!improve || improving || !prompt.trim()) return;
    const before = prompt;
    setImproving(true);
    setImproveError(false);
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    const r = await improve(before, ctl.signal);
    if (ctl.signal.aborted) return;
    setImproving(false);
    if (r.ok) {
      applyPrompt(r.prompt);
      setUndoText(before);
      AccessibilityInfo.announceForAccessibility?.(t('ws.describe.improved'));
    } else if (!r.quiet) setImproveError(true);
  };

  /** RR-3: an idea chip fills the box with its words (typed words are replaced, as with Undo). */
  const pickIdea = (text: string) => {
    setUndoText(null);
    setImproveError(false);
    applyPrompt(text);
  };

  const undoImprove = () => {
    if (undoText === null) return;
    applyPrompt(undoText);
    setUndoText(null);
  };
  const promptEmpty = prompt.trim().length === 0;

  return (
    <View testID="ws-settings">
      <View style={k.ask}>
        <WsText variant="title3" header>
          {t('ws.ask.title')}
        </WsText>
        <TextInput
          testID="ws-prompt"
          accessibilityLabel={t('ws.ask.title')}
          accessibilityHint={t('ws.describe.counter', { n: prompt.length, max: promptMax })}
          value={prompt}
          maxLength={promptMax}
          multiline
          placeholder={t('ws.ask.placeholder')}
          placeholderTextColor={c.textTertiary}
          editable={!disabled}
          onFocus={onPromptFocus}
          onChangeText={onPrompt}
          style={[k.prompt, k.promptLarge]}
        />
        <WsText variant="caption" tone="secondary" live={nearLimit}>
          {t('ws.describe.counter', { n: prompt.length, max: promptMax })}
        </WsText>
        {prompt.length >= promptMax ? (
          <WsText variant="small" tone="danger">
            {t('ws.describe.over', { max: promptMax })}
          </WsText>
        ) : problem === 'markup' ? (
          <WsText variant="small" tone="danger">
            {t('ws.err.validation_failed')}
          </WsText>
        ) : null}
        <View
          style={k.ideas}
          accessibilityRole="list"
          accessibilityLabel={t('ws.ask.ideas')}
          testID="ws-ideas"
        >
          {ASK_IDEAS.map((key) => (
            <Pressable
              key={key}
              testID={`ws-idea-${key.slice(-1)}`}
              accessibilityRole="button"
              accessibilityLabel={t('ws.ask.idea_label', { idea: t(key) })}
              accessibilityState={{ disabled }}
              onPress={disabled ? undefined : () => pickIdea(t(key))}
              style={({ pressed }) => [k.idea, disabled && k.ideaOff, pressed && k.ideaPressed]}
            >
              <WsText variant="small">{t(key)}</WsText>
            </Pressable>
          ))}
        </View>
        {improve ? (
          <View style={k.improveRow}>
            <WsButton
              testID="ws-improve"
              label={improving ? t('ws.describe.improving') : t('ws.describe.improve')}
              variant="secondary"
              small
              busy={improving}
              disabled={disabled || promptEmpty}
              hint={promptEmpty ? t('ws.describe.improve_disabled') : undefined}
              onPress={() => void runImprove()}
            />
            {undoText !== null && !improving ? (
              <WsButton
                testID="ws-improve-undo"
                label={t('ws.describe.undo')}
                variant="tertiary"
                small
                disabled={disabled}
                onPress={undoImprove}
              />
            ) : null}
          </View>
        ) : null}
        {improve && promptEmpty && !improving ? (
          <Help>{t('ws.describe.improve_disabled')}</Help>
        ) : null}
        {improve && undoText !== null && !improving ? (
          <WsText variant="small" tone="secondary" live testID="ws-improved">
            {t('ws.describe.improved')}
          </WsText>
        ) : null}
        {improve && improveError ? (
          <WsText variant="small" tone="danger" live testID="ws-improve-error">
            {t('ws.describe.improve_error')}
          </WsText>
        ) : null}
      </View>

      <View style={k.assume}>
        <Pressable
          testID="ws-assume"
          accessibilityRole="button"
          accessibilityState={{ expanded: assumeOpen }}
          accessibilityLabel={t('ws.assume.label', { line: assumed })}
          onPress={() => setAssumeOpen((v) => !v)}
          style={k.assumeRow}
        >
          <View style={k.assumeText}>
            <WsText variant="small" tone="secondary" testID="ws-assume-line">
              {assumed}
            </WsText>
          </View>
          <WsText variant="label">
            {assumeOpen ? t('ws.assume.done') : t('ws.assume.change')}
          </WsText>
        </Pressable>
        {assumeOpen ? (
          <View testID="ws-assume-pickers">
            <WsSection title={t('ws.room.title')}>
              <RoomTypePicker
                roomTypes={roomTypes}
                value={draft.room_type}
                onChange={(v) => set({ room_type: v })}
                disabled={disabled}
              />
            </WsSection>

            <WsSection title={t('ws.style.title')}>
              <StylePicker
                styleLoad={styleLoad}
                value={draft.style_id ?? null}
                onChange={(id) => set({ style_id: id })}
                disabled={disabled}
                readingDone={readingDone}
              />
            </WsSection>
          </View>
        ) : null}
      </View>

      <WsSection title={t('ws.photo.title')}>{photo}</WsSection>

      {understanding && reading?.v3 ? (
        <>
          {understanding}
          <NeedsToKnow
            key={reading.run_id}
            draft={draft}
            onChange={onChange}
            reading={reading}
            roomTypes={roomTypes}
            prompt={prompt}
            promptMax={promptMax}
            setPrompt={pickIdea}
            budget={budget}
            disabled={disabled}
          />
        </>
      ) : null}

      <View style={k.fine}>
        <Pressable
          testID="ws-more-toggle"
          accessibilityRole="button"
          accessibilityState={{ expanded: moreOpen }}
          accessibilityLabel={
            moreChanged > 0
              ? `${t('ws.more.title')}, ${t('ws.settings.changed', { n: moreChanged })}`
              : t('ws.more.title')
          }
          accessibilityHint={t('ws.more.hint')}
          onPress={() => {
            setMoreSeen(true);
            setMoreOpen((v) => !v);
          }}
          style={k.fineHead}
        >
          <WsText variant="label">
            {moreChanged > 0
              ? `${t('ws.more.title')} · ${t('ws.settings.changed', { n: moreChanged })}`
              : t('ws.more.title')}
          </WsText>
          {moreOpen ? (
            <Icon name="chevron-up" size={size.iconMd} color={c.textSecondary} />
          ) : (
            <Icon name="chevron-down" size={size.iconMd} color={c.textSecondary} />
          )}
        </Pressable>
        {moreSeen ? (
          <View testID="ws-more" style={moreOpen ? k.moreBody : k.hidden}>
            {more ?? null}
            <WsSection title={t('ws.stays.title')}>
              <WsSegmented
                label={t('ws.stays.title')}
                options={stays()}
                value={preservation}
                onChange={(v) => onChange(withPreservation(draft, v))}
                disabled={disabled}
              />
              <Help>{t(`ws.stays.${preservation}_help` as WsKey)}</Help>
            </WsSection>
            {budget ? (
              <WsSection title={t('ws.budget.title')}>
                <WsSegmented
                  label={t('ws.budget.title')}
                  options={budgetChoices()}
                  value={budget.value ?? NO_BAND}
                  onChange={(v) => budget.onChange(v === NO_BAND ? null : v)}
                  disabled={disabled}
                />
                <Help>{t('ws.budget.help')}</Help>
              </WsSection>
            ) : null}
            <View style={k.fine}>
              <Pressable
                testID="ws-fine-toggle"
                accessibilityRole="button"
                accessibilityState={{ expanded: fineOpen }}
                accessibilityLabel={
                  changed > 0
                    ? `${t('ws.fine.title')}, ${t('ws.settings.changed', { n: changed })}`
                    : t('ws.fine.title')
                }
                onPress={() => setFineOpen((v) => !v)}
                style={k.fineHead}
              >
                <WsText variant="eyebrow" tone="secondary">
                  {changed > 0
                    ? `${t('ws.fine.title')} · ${t('ws.settings.changed', { n: changed })}`
                    : t('ws.fine.title')}
                </WsText>
                {fineOpen ? (
                  <Icon name="chevron-up" size={size.iconMd} color={c.textSecondary} />
                ) : (
                  <Icon name="chevron-down" size={size.iconMd} color={c.textSecondary} />
                )}
              </Pressable>
              {fineOpen ? (
                <View style={k.fineBody}>
                  {changed > 0 ? (
                    <WsButton
                      label={t('ws.settings.reset')}
                      variant="tertiary"
                      small
                      disabled={disabled}
                      onPress={() => {
                        setSeedText('');
                        onChange(resetFineTune(draft));
                      }}
                    />
                  ) : null}
                  <FineRow
                    title={t('ws.fine.time.title')}
                    help={t('ws.fine.time.auto_help')}
                    choices={TIME}
                    value={draft.lighting?.time_of_day ?? AUTO}
                    onChange={(v) => set({ lighting: { ...draft.lighting, time_of_day: v } })}
                    disabled={disabled}
                  />
                  <FineRow
                    title={t('ws.fine.lights.title')}
                    help={t('ws.fine.lights.auto_help')}
                    choices={LIGHTS}
                    value={draft.lighting?.fixtures ?? AUTO}
                    onChange={(v) => set({ lighting: { ...draft.lighting, fixtures: v } })}
                    disabled={disabled}
                  />
                  <FineRow
                    title={t('ws.fine.furnishing.title')}
                    help={t('ws.fine.furnishing.auto_help')}
                    choices={FURNISHING}
                    value={draft.furnishing ?? AUTO}
                    onChange={(v) => set({ furnishing: v })}
                    disabled={disabled}
                  />
                  <FineRow
                    title={t('ws.fine.plants.title')}
                    help={t('ws.fine.plants.auto_help')}
                    choices={PLANTS}
                    value={draft.plants ?? AUTO}
                    onChange={(v) => set({ plants: v })}
                    disabled={disabled}
                  />
                  <FineRow
                    title={t('ws.fine.decor.title')}
                    help={t('ws.fine.decor.auto_help')}
                    choices={DECOR}
                    value={draft.accessories ?? AUTO}
                    onChange={(v) => set({ accessories: v })}
                    disabled={disabled}
                  />
                  <FineRow
                    title={t('ws.fine.floor.title')}
                    help={t('ws.fine.floor.auto_help')}
                    choices={FLOOR}
                    value={draft.materials?.floor ?? AUTO}
                    onChange={(v) =>
                      set({ materials: { ...draft.materials, floor: v === AUTO ? null : v } })
                    }
                    disabled={disabled}
                  />
                  <FineRow
                    title={t('ws.fine.walls.title')}
                    help={t('ws.fine.walls.auto_help')}
                    choices={WALLS}
                    value={draft.materials?.walls ?? AUTO}
                    onChange={(v) =>
                      set({ materials: { ...draft.materials, walls: v === AUTO ? null : v } })
                    }
                    disabled={disabled}
                  />
                  <FineRow
                    title={t('ws.fine.mood.title')}
                    help={t('ws.fine.mood.auto_help')}
                    choices={MOOD}
                    value={draft.colour_mood ?? AUTO}
                    onChange={(v) => set({ colour_mood: v })}
                    disabled={disabled}
                  />

                  <View style={k.fineRow}>
                    <WsText variant="label">{t('ws.fine.camera.title')}</WsText>
                    {preservation === 'strict' ? (
                      <Help>{t('ws.fine.camera.strict_note')}</Help>
                    ) : (
                      <>
                        <WsSegmented
                          label={t('ws.fine.camera.title')}
                          options={[
                            { value: 'auto', label: auto() },
                            { value: 'manual', label: t('ws.fine.camera.manual') },
                          ]}
                          value={camera.mode}
                          onChange={(v) =>
                            set({ camera: v === 'auto' ? { mode: 'auto' } : MANUAL_DEFAULT })
                          }
                          disabled={disabled}
                        />
                        {camera.mode === 'auto' ? (
                          <Help>{t('ws.fine.camera.auto_help')}</Help>
                        ) : (
                          <CameraManual
                            camera={camera}
                            onChange={(cam) => set({ camera: cam })}
                            disabled={disabled}
                          />
                        )}
                      </>
                    )}
                  </View>

                  <View style={k.fineRow}>
                    <WsText variant="label">{t('ws.fine.concepts.title')}</WsText>
                    <ConceptsStepper
                      value={effectiveConcepts(draft, cap)}
                      cap={cap}
                      disabled={disabled}
                      onChange={(n) => set({ concepts: n })}
                    />
                    <Help>
                      {cap <= 1 ? t('ws.fine.concepts.fixed') : t('ws.fine.concepts.help')}
                    </Help>
                  </View>

                  {seedShown ? (
                    <View style={k.fineRow}>
                      <WsText variant="label">{t('ws.fine.seed.title')}</WsText>
                      <View style={k.seedRow}>
                        <TextInput
                          testID="ws-seed"
                          accessibilityLabel={t('ws.fine.seed.title')}
                          keyboardType="number-pad"
                          value={seedText}
                          placeholder={t('ws.fine.seed.placeholder')}
                          placeholderTextColor={c.textTertiary}
                          editable={!disabled}
                          onChangeText={(v) => {
                            setSeedText(v);
                            const n = parseSeed(v);
                            if (n !== 'invalid') set({ seed: n });
                          }}
                          style={[k.prompt, k.seed]}
                        />
                        <WsButton
                          label={t('ws.fine.seed.randomise')}
                          variant="secondary"
                          small
                          disabled={disabled}
                          onPress={() => {
                            const n = Math.floor(Math.random() * 1_000_000_000);
                            setSeedText(String(n));
                            set({ seed: n });
                          }}
                        />
                      </View>
                      <WsText variant="small" tone={seed === 'invalid' ? 'danger' : 'secondary'}>
                        {seed === 'invalid' ? t('ws.fine.seed.invalid') : t('ws.fine.seed.help')}
                      </WsText>
                    </View>
                  ) : null}

                  {memory ? (
                    <PreferencesSection
                      preferences={memory.preferences}
                      styleName={styleName}
                      onChange={memory.onChange}
                      disabled={disabled}
                    />
                  ) : null}

                  <VastuSection
                    on={draft.vastu === 'on'}
                    onToggle={(on) => set({ vastu: on ? 'on' : 'off' })}
                    vastu={vastu}
                    disabled={disabled}
                    facing={vastuFacing}
                  />
                </View>
              ) : null}
            </View>
            {references ?? null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

function ConceptsStepper({
  value,
  cap,
  disabled,
  onChange,
}: {
  value: number;
  cap: number;
  disabled: boolean;
  onChange: (n: number) => void;
}) {
  const fixed = cap <= 1;
  const text = value === 1 ? t('ws.fine.concepts.one') : t('ws.fine.concepts.value', { n: value });
  const lessOff = disabled || fixed || value <= 1;
  const moreOff = disabled || fixed || value >= cap;
  return (
    <View style={k.stepper} testID="ws-concepts-stepper">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('ws.fine.concepts.decrease')}
        accessibilityState={{ disabled: lessOff }}
        onPress={lessOff ? undefined : () => onChange(value - 1)}
        style={k.stepButton}
      >
        <Icon name="minus" size={size.iconMd} color={lessOff ? c.textDisabled : c.textPrimary} />
      </Pressable>
      <WsText variant="label" live>
        {text}
      </WsText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('ws.fine.concepts.increase')}
        accessibilityState={{ disabled: moreOff }}
        onPress={moreOff ? undefined : () => onChange(value + 1)}
        style={k.stepButton}
      >
        <Icon name="add" size={size.iconMd} color={moreOff ? c.textDisabled : c.textPrimary} />
      </Pressable>
    </View>
  );
}

// ---- camera pickers: plan view and section view, drawn as line diagrams ------------------------

/** Where each camera point sits on the plan drawing (a 200 by 140 room outline), as on the web. */
const PLAN_POINTS: Record<CameraDirection, [number, number]> = {
  front: [100, 132],
  corner_left: [14, 128],
  corner_right: [186, 128],
  left: [8, 70],
  right: [192, 70],
  back: [100, 8],
};
const HEIGHT_POINTS: Record<CameraHeight, number> = { low: 112, eye: 84, high: 44, top: 16 };
const gold = workspaceAccent.gold;

function CameraManual({
  camera,
  onChange,
  disabled,
}: {
  camera: Extract<CameraChoice, { mode: 'manual' }>;
  onChange: (cam: CameraChoice) => void;
  disabled: boolean;
}) {
  const dirLabel = (d: CameraDirection) => t(`ws.fine.camera.${d}` as WsKey);
  const heightLabel = (h: CameraHeight) => t(`ws.fine.camera.${h}` as WsKey);
  const [cx, cy] = PLAN_POINTS[camera.direction];
  const hy = HEIGHT_POINTS[camera.height];
  return (
    <View style={k.camera} testID="ws-camera-manual">
      <WsText variant="label">{t('ws.fine.camera.direction')}</WsText>
      <Help>{t('ws.fine.camera.direction_help')}</Help>
      <View
        style={k.picker}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Svg viewBox="0 0 200 140" width="100%" height={space[80] + space[40]}>
          <Rect
            x={20}
            y={20}
            width={160}
            height={100}
            stroke={gold}
            strokeWidth={1.5}
            fill="none"
          />
          <Path
            d="M20 60 v24 M20 60 a24 24 0 0 1 24 24"
            stroke={gold}
            strokeWidth={1.5}
            fill="none"
          />
          <Line x1={80} y1={20} x2={120} y2={20} stroke={gold} strokeWidth={3} />
          {(Object.keys(PLAN_POINTS) as CameraDirection[]).map((d) => (
            <Circle
              key={d}
              cx={PLAN_POINTS[d][0]}
              cy={PLAN_POINTS[d][1]}
              r={4}
              stroke={gold}
              fill="none"
            />
          ))}
          <Circle cx={cx} cy={cy} r={6} fill={gold} />
          <Path d={`M${cx} ${cy} L100 70`} stroke={gold} strokeDasharray="4 3" strokeWidth={1.5} />
        </Svg>
      </View>
      <WsChips
        label={t('ws.fine.camera.direction')}
        options={DIRECTIONS.map((d) => ({ value: d, label: dirLabel(d) }))}
        value={camera.direction}
        onChange={(d) => onChange({ ...camera, direction: d })}
        disabled={disabled}
      />
      <Help>
        {camera.direction === 'front'
          ? t('ws.fine.camera.front_help')
          : t('ws.fine.camera.invented')}
      </Help>

      <WsText variant="label">{t('ws.fine.camera.height')}</WsText>
      <Help>{t('ws.fine.camera.height_help')}</Help>
      <View
        style={k.picker}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Svg viewBox="0 0 200 130" width="100%" height={space[80] + space[32]}>
          <Path
            d="M10 10 H190 M10 124 H190 M30 10 V124"
            stroke={gold}
            strokeWidth={1.5}
            fill="none"
          />
          {(Object.keys(HEIGHT_POINTS) as CameraHeight[]).map((h) => (
            <Circle key={h} cx={60} cy={HEIGHT_POINTS[h]} r={4} stroke={gold} fill="none" />
          ))}
          <Circle cx={60} cy={hy} r={6} fill={gold} />
          <Path
            d={`M60 ${hy} L170 ${camera.height === 'top' ? 110 : 80}`}
            stroke={gold}
            strokeDasharray="4 3"
            strokeWidth={1.5}
          />
        </Svg>
      </View>
      <WsChips
        label={t('ws.fine.camera.height')}
        options={HEIGHTS.map((h) => ({ value: h, label: heightLabel(h) }))}
        value={camera.height}
        onChange={(h) => onChange({ ...camera, height: h })}
        disabled={disabled}
      />

      <WsText variant="label">{t('ws.fine.camera.lens')}</WsText>
      <WsChips
        label={t('ws.fine.camera.lens')}
        options={LENSES.map((l) => ({ value: l, label: t(`ws.fine.camera.${l}` as WsKey) }))}
        value={camera.lens}
        onChange={(l) => onChange({ ...camera, lens: l })}
        disabled={disabled}
      />
    </View>
  );
}

const k = StyleSheet.create({
  improveRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[8] },
  prompt: {
    ...typography.body,
    color: c.textPrimary,
    minHeight: size.textArea,
    padding: space[12],
    borderRadius: radius.field,
    borderWidth: size.hairline,
    borderColor: c.borderControl,
    backgroundColor: c.surfaceCard,
    textAlignVertical: 'top',
  },
  ask: { gap: space[8], paddingVertical: space[12] },
  promptLarge: { minHeight: size.textArea * 1.6 },
  ideas: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  idea: {
    minHeight: size.target,
    justifyContent: 'center',
    paddingHorizontal: size.chipPadX,
    paddingVertical: space[4],
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: c.borderControl,
    backgroundColor: c.surfaceCard,
  },
  ideaOff: { opacity: 0.6 },
  ideaPressed: { backgroundColor: c.selectedBg, borderColor: c.borderSelected },
  assume: { gap: space[8], paddingVertical: space[4] },
  assumeRow: { flexDirection: 'row', alignItems: 'center', gap: space[12], minHeight: size.target },
  assumeText: { flex: 1 },
  fine: { paddingVertical: space[12] },
  moreBody: { gap: space[4] },
  hidden: { display: 'none' },
  fineHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: size.target,
  },
  fineBody: { gap: space[16] },
  fineRow: { gap: space[8] },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: space[16] },
  stepButton: {
    width: size.target,
    height: size.target,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: c.actionSecondaryBorder,
  },
  camera: { gap: space[8] },
  picker: { backgroundColor: c.surfaceInverse, borderRadius: radius.tile, padding: space[8] },
  seedRow: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  seed: { flex: 1, minHeight: size.field },
});
