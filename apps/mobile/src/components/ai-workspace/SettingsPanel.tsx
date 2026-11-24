/*
 * 02-SCREEN-SPECS.md section 3 "Settings panel" on the phone (the sheet content): Photo, Room type,
 * Style, Describe, What stays and the folded Fine-tune group, every control bound to
 * `WorkspaceSettings` with the same set and rules as the web panel (04A): room types and styles from
 * the public routes, "What stays" (Strict resets a manual camera), the describe box with its counter
 * to the stored limit, "N changed" and "Reset to Auto", the camera plan and section pickers drawn
 * with react-native-svg in gold on green, concepts 1 to the stored maximum (fixed at 1 while
 * `redesign_variations` is not on), and Seed only when the payload says the image service applies
 * seeds. ARD 06: "Improve" under the describe box when the host passes `improve` (the project says
 * `prompt_assist` and the device is online), with one level of Undo. Not rendered: reference slots
 * (P08). No control without an effect.
 */

import type {
  CameraChoice,
  CameraDirection,
  CameraHeight,
  CameraLens,
  PreservationMode,
  WorkspaceRoomTypeItem,
  WorkspaceSettings,
} from '@tatva/contracts';
import { ChevronDown, ChevronUp, Minus, Plus } from 'lucide-react-native';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';
import type { StyleLoad } from '@/lib/workspace';
import { radius, size, space, typography } from '@/theme';
import { workspaceAccent, workspaceColor as c } from '@/theme/workspace';
import { WS, t, type WsKey } from './workspace-copy';
import {
  effectiveConcepts,
  overrideCount,
  parseSeed,
  promptProblem,
  resetFineTune,
  withPreservation,
} from './workspace-model';
import { WsButton, WsChips, WsSection, WsSegmented, WsText, type ChipOption } from './ws-kit';

const has = (k: string): k is WsKey => k in WS;
const label = (k: string, fallback: string) => (has(k) ? t(k) : fallback);
const AUTO = 'auto';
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

/** The room types from the public route (in their order), Auto first. */
export function roomChoices(items: readonly WorkspaceRoomTypeItem[]): ChipOption<string>[] {
  const rest = items
    .slice()
    .sort((a, b) => a.order - b.order)
    .filter((i) => i.value !== 'auto')
    .map((i) => ({ value: String(i.value), label: label(`ws.room.${i.value}`, i.label) }));
  return [{ value: AUTO, label: auto() }, ...rest];
}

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
}: {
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
}) {
  const [fineOpen, setFineOpen] = useState(false);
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

  const styleChoices: { value: string | null; label: string }[] = [
    { value: null, label: auto() },
    ...styleLoad.items.map((st) => ({
      value: st.id,
      label: label(`ws.style.${st.slug.replace(/-/g, '_')}`, st.name),
    })),
  ];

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

  const undoImprove = () => {
    if (undoText === null) return;
    applyPrompt(undoText);
    setUndoText(null);
  };
  const promptEmpty = prompt.trim().length === 0;

  return (
    <View testID="ws-settings">
      <WsSection title={t('ws.photo.title')}>{photo}</WsSection>

      <WsSection title={t('ws.room.title')}>
        <WsChips
          testID="ws-room"
          label={t('ws.room.title')}
          options={roomChoices(roomTypes)}
          value={draft.room_type ?? AUTO}
          onChange={(v) => set({ room_type: v as WorkspaceSettings['room_type'] })}
          disabled={disabled}
        />
        {(draft.room_type ?? AUTO) === AUTO ? <Help>{t('ws.room.auto_help')}</Help> : null}
      </WsSection>

      <WsSection title={t('ws.style.title')}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          accessibilityRole="radiogroup"
          accessibilityLabel={t('ws.style.title')}
          contentContainerStyle={k.tiles}
          testID="ws-style"
        >
          {styleChoices.map((o) => {
            const on = (draft.style_id ?? null) === o.value;
            return (
              <Pressable
                key={o.value ?? AUTO}
                accessibilityRole="radio"
                accessibilityLabel={o.label}
                accessibilityState={{ checked: on, disabled }}
                onPress={disabled ? undefined : () => set({ style_id: o.value })}
                style={[k.tile, on && k.tileOn]}
              >
                <WsText variant="label" tone={on ? 'onInverse' : 'primary'}>
                  {o.label}
                </WsText>
              </Pressable>
            );
          })}
        </ScrollView>
        {styleLoad.state === 'failed' ? (
          <Help>{t('ws.style.load_error')}</Help>
        ) : (draft.style_id ?? null) === null ? (
          <Help>{t('ws.style.auto_help')}</Help>
        ) : null}
      </WsSection>

      <WsSection title={t('ws.describe.title')}>
        <TextInput
          testID="ws-prompt"
          accessibilityLabel={t('ws.describe.title')}
          accessibilityHint={t('ws.describe.counter', { n: prompt.length, max: promptMax })}
          value={prompt}
          maxLength={promptMax}
          multiline
          placeholder={t('ws.describe.placeholder')}
          placeholderTextColor={c.textTertiary}
          editable={!disabled}
          onFocus={onPromptFocus}
          onChangeText={onPrompt}
          style={k.prompt}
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
      </WsSection>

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
            <ChevronUp size={size.iconMd} color={c.textSecondary} strokeWidth={size.iconStroke} />
          ) : (
            <ChevronDown size={size.iconMd} color={c.textSecondary} strokeWidth={size.iconStroke} />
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
              <Help>{cap <= 1 ? t('ws.fine.concepts.fixed') : t('ws.fine.concepts.help')}</Help>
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
        <Minus size={size.iconMd} color={lessOff ? c.textDisabled : c.textPrimary} />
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
        <Plus size={size.iconMd} color={moreOff ? c.textDisabled : c.textPrimary} />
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
  tiles: { gap: space[8] },
  tile: {
    minHeight: size.target + space[16],
    minWidth: space[80] + space[16],
    paddingHorizontal: space[12],
    justifyContent: 'center',
    borderRadius: radius.tile,
    borderWidth: size.hairline,
    borderColor: c.borderSubtle,
    backgroundColor: c.surfaceCard,
  },
  tileOn: { backgroundColor: c.surfaceInverse, borderColor: workspaceAccent.gold, borderWidth: 2 },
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
  fine: { paddingVertical: space[12] },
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
