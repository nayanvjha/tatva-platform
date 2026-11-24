'use client';

/*
 * Screen 3 "Settings panel" in 02-SCREEN-SPECS.md: Photo, Room type, Style, Describe, What stays and
 * the folded Fine-tune group, every control bound to `WorkspaceSettings` (sent whole as the draft and
 * as `GenerateConceptsRequest.settings`). Not rendered here: References (P08, flag
 * `ai_workspace_references`); the Seed row only when the payload says the image service applies
 * seeds (`seed_supported`). ARD 06: Improve rewrites the describe box through prompt-assist (only
 * when the page passes `improve`, that is `prompt_assist` is true and the page is online), with one
 * level of Undo. No control without an effect.
 */

import {
  workspaceRoomTypeList,
  type CameraChoice,
  type CameraDirection,
  type CameraHeight,
  type CameraLens,
  type PreservationMode,
  type WorkspaceRoomTypeItem,
  type WorkspaceSettings,
  type WorkspaceStyle,
} from '@tatva/contracts';
import { ChevronDown, ChevronUp, Minus, Plus } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { WS, t, type WsKey } from './workspace-copy';
import {
  effectiveConcepts,
  overrideCount,
  parseSeed,
  promptProblem,
  resetFineTune,
  withPreservation,
} from './workspace-model';
import styles from './workspace.module.css';

export interface StyleLoad {
  state: 'loading' | 'ready' | 'failed';
  items: WorkspaceStyle[];
}

const has = (k: string): k is WsKey => k in WS;
const label = (k: string, fallback: string) => (has(k) ? t(k) : fallback);

// ---- a single-choice group with roving focus and arrow keys --------------------------------------

export interface Choice<T> {
  value: T;
  label: string;
}

export function RadioGroup<T>({
  label: groupLabel,
  choices,
  value,
  onChange,
  disabled,
  kind = 'chip',
  describedBy,
}: {
  label: string;
  choices: readonly Choice<T>[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
  kind?: 'chip' | 'segment' | 'tile' | 'point';
  describedBy?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const at = Math.max(
    0,
    choices.findIndex((c) => Object.is(c.value, value)),
  );
  const move = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? -1
          : 0;
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? choices.length - 1 : null;
    if (!step && to === null) return;
    e.preventDefault();
    const next = to ?? (i + step + choices.length) % choices.length;
    refs.current[next]?.focus();
    if (!disabled) onChange(choices[next]!.value);
  };
  const cls =
    kind === 'segment'
      ? styles.segment
      : kind === 'tile'
        ? styles.tile
        : kind === 'point'
          ? styles.point
          : styles.chip;
  const wrap =
    kind === 'segment'
      ? styles.segmented
      : kind === 'tile'
        ? styles.tiles
        : kind === 'point'
          ? styles.points
          : styles.chips;
  return (
    <div
      role="radiogroup"
      aria-label={groupLabel}
      aria-describedby={describedBy}
      aria-disabled={disabled || undefined}
      className={wrap}
    >
      {choices.map((c, i) => {
        const checked = i === at;
        return (
          <button
            key={String(c.value)}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            className={cls}
            onClick={() => !disabled && onChange(c.value)}
            onKeyDown={(e) => move(e, i)}
          >
            {c.label}
          </button>
        );
      })}
    </div>
  );
}

function Section({ title, children, id }: { title: string; children: ReactNode; id?: string }) {
  return (
    <section className={styles.section} aria-labelledby={id}>
      <h3 id={id} className={styles.eyebrow}>
        {title}
      </h3>
      {children}
    </section>
  );
}

// ---- options -----------------------------------------------------------------------------------

const auto = t('ws.settings.auto');
const opts = <T extends string>(prefix: string, values: readonly T[]): Choice<T | 'auto'>[] => [
  { value: 'auto', label: auto },
  ...values.map((v) => ({ value: v, label: t(`${prefix}.${v}` as WsKey) })),
];
const nullable = <T extends string>(prefix: string, values: readonly T[]): Choice<T | null>[] => [
  { value: null, label: auto },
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
export const FLOOR = nullable('ws.fine.floor', [
  'keep',
  'vitrified_tile',
  'marble',
  'wood',
  'terrazzo',
  'stone',
  'polished_concrete',
] as const);
export const WALLS = nullable('ws.fine.walls', [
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

/** The room types from the public route, else the same fixed list from contracts. */
export function roomChoices(items: WorkspaceRoomTypeItem[] | null): Choice<string>[] {
  const list = (items && items.length ? items : workspaceRoomTypeList().items)
    .slice()
    .sort((a, b) => a.order - b.order);
  const rest = list
    .filter((i) => i.value !== 'auto')
    .map((i) => ({ value: String(i.value), label: label(`ws.room.${i.value}`, i.label) }));
  return [{ value: 'auto', label: auto }, ...rest];
}

const STYLE_FIRST = 6;

const STAYS: Choice<PreservationMode>[] = [
  { value: 'strict', label: t('ws.stays.strict') },
  { value: 'flexible', label: t('ws.stays.flexible') },
  { value: 'conceptual', label: t('ws.stays.conceptual') },
];

// ---- the panel -----------------------------------------------------------------------------------

/** ARD 06: what one Improve call answered. `consent`: the API asked for AI consent first. */
export type ImproveResult = { ok: true; prompt: string } | { ok: false; consent: boolean };

/** ARD 06: the page's prompt-assist call and its consent step (the page owns both). */
export interface ImproveControl {
  run: (prompt: string) => Promise<ImproveResult>;
  /** Shows the consent dialog; `retry` runs once the person agrees (never when they decline). */
  onConsent: (retry: () => void) => void;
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
  improve = null,
  promptNote = null,
}: {
  draft: WorkspaceSettings;
  onChange: (next: WorkspaceSettings) => void;
  roomTypes: WorkspaceRoomTypeItem[] | null;
  styleLoad: StyleLoad;
  cap: number;
  promptMax: number;
  seedShown: boolean;
  /** Offline: the controls read but do not change. */
  disabled: boolean;
  photo: ReactNode;
  /** ARD 06: Improve, or null to leave it out (guest, offline, prompt-assist not set up). */
  improve?: ImproveControl | null;
  /** ARD 06: one line under the describe box ("Part of your description was not used"). */
  promptNote?: string | null;
}) {
  const ids = useId();
  const [improving, setImproving] = useState(false);
  const [undoText, setUndoText] = useState<string | null>(null);
  const [improveSaid, setImproveSaid] = useState<'improved' | 'error' | null>(null);
  // The latest draft, so an answer that comes back later never puts older choices back.
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  const [fineOpen, setFineOpen] = useState(false);
  const [allStyles, setAllStyles] = useState(false);
  const [prompt, setPrompt] = useState(draft.prompt ?? '');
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

  const styleChoices: Choice<string | null>[] = [
    { value: null, label: auto },
    ...styleLoad.items.map((s) => ({
      value: s.id,
      label: label(`ws.style.${s.slug.replace(/-/g, '_')}`, s.name),
    })),
  ];
  const shownStyles = allStyles ? styleChoices : styleChoices.slice(0, STYLE_FIRST + 1);

  const onPrompt = (text: string) => {
    const capped = text.slice(0, promptMax);
    setPrompt(capped);
    // Words with markup are not saved (the API refuses `<` and `>`); the field says so.
    if (promptProblem(capped, promptMax) === null)
      onChange({ ...draftRef.current, prompt: capped });
  };

  const typed = (text: string) => {
    // Typing after Improve keeps the new words; Undo then has nothing to go back to.
    setUndoText(null);
    setImproveSaid(null);
    onPrompt(text);
  };

  const runImprove = async (text: string, retried: boolean) => {
    if (!improve) return;
    setImproving(true);
    setImproveSaid(null);
    const r = await improve.run(text);
    setImproving(false);
    if (r.ok) {
      setUndoText(text);
      onPrompt(r.prompt);
      setImproveSaid('improved');
      return;
    }
    // Consent first, then one more try; any other answer leaves the words as they were.
    if (r.consent && !retried) return improve.onConsent(() => void runImprove(text, true));
    setImproveSaid('error');
  };

  const undo = () => {
    if (undoText === null) return;
    onPrompt(undoText);
    setUndoText(null);
    setImproveSaid(null);
  };

  const empty = prompt.trim().length === 0;
  const improveOff = empty || improving || disabled;

  return (
    <div>
      <Section title={t('ws.photo.title')} id={`${ids}-photo`}>
        {photo}
      </Section>

      <Section title={t('ws.room.title')} id={`${ids}-room`}>
        <RadioGroup
          label={t('ws.room.title')}
          choices={roomChoices(roomTypes)}
          value={draft.room_type ?? 'auto'}
          onChange={(v) => set({ room_type: v as WorkspaceSettings['room_type'] })}
          disabled={disabled}
          describedBy={`${ids}-room-help`}
        />
        {(draft.room_type ?? 'auto') === 'auto' ? (
          <p id={`${ids}-room-help`} className={styles.help}>
            {t('ws.room.auto_help')}
          </p>
        ) : null}
      </Section>

      <Section title={t('ws.style.title')} id={`${ids}-style`}>
        <RadioGroup
          label={t('ws.style.title')}
          kind="tile"
          choices={shownStyles}
          value={draft.style_id ?? null}
          onChange={(v) => set({ style_id: v })}
          disabled={disabled}
          describedBy={`${ids}-style-help`}
        />
        {styleChoices.length > STYLE_FIRST + 1 ? (
          <button
            type="button"
            className={styles.linkButton}
            aria-expanded={allStyles}
            onClick={() => setAllStyles((v) => !v)}
          >
            {allStyles ? t('ws.style.show_less') : t('ws.style.show_all')}
          </button>
        ) : null}
        {styleLoad.state === 'failed' ? (
          <p className={styles.help}>{t('ws.style.load_error')}</p>
        ) : (draft.style_id ?? null) === null ? (
          <p id={`${ids}-style-help`} className={styles.help}>
            {t('ws.style.auto_help')}
          </p>
        ) : null}
      </Section>

      <Section title={t('ws.describe.title')} id={`${ids}-describe`}>
        <label htmlFor={`${ids}-prompt`} className="visually-hidden">
          {t('ws.describe.title')}
        </label>
        <textarea
          id={`${ids}-prompt`}
          className={styles.textarea}
          value={prompt}
          maxLength={promptMax}
          placeholder={t('ws.describe.placeholder')}
          aria-describedby={`${ids}-counter ${ids}-prompt-error`}
          aria-invalid={problem === 'markup' || undefined}
          readOnly={disabled || improving}
          onChange={(e) => typed(e.target.value)}
        />
        <p
          id={`${ids}-counter`}
          className={styles.counter}
          aria-live={nearLimit ? 'polite' : 'off'}
        >
          {t('ws.describe.counter', { n: prompt.length, max: promptMax })}
        </p>
        <p id={`${ids}-prompt-error`} className={styles.error} role="alert">
          {prompt.length >= promptMax
            ? t('ws.describe.over', { max: promptMax })
            : problem === 'markup'
              ? t('ws.err.validation_failed')
              : ''}
        </p>
        {improve ? (
          <div className={styles.improveRow}>
            <button
              type="button"
              className={styles.iconButton}
              aria-disabled={improveOff || undefined}
              aria-describedby={empty ? `${ids}-improve-help` : undefined}
              aria-busy={improving || undefined}
              data-improve=""
              onClick={() => {
                if (!improveOff) void runImprove(prompt, false);
              }}
            >
              {improving ? t('ws.describe.improving') : t('ws.describe.improve')}
            </button>
            {undoText !== null && !improving ? (
              <button type="button" className={styles.linkButton} onClick={undo}>
                {t('ws.describe.undo')}
              </button>
            ) : null}
            {empty ? (
              <p id={`${ids}-improve-help`} className={styles.help}>
                {t('ws.describe.improve_disabled')}
              </p>
            ) : null}
          </div>
        ) : null}
        {improve ? (
          <p className={improveSaid === 'error' ? styles.error : styles.help} role="status">
            {improveSaid === 'improved'
              ? t('ws.describe.improved')
              : improveSaid === 'error'
                ? t('ws.describe.improve_error')
                : ''}
          </p>
        ) : null}
        {promptNote ? (
          <p className={styles.warn} data-note="not-used">
            {promptNote}
          </p>
        ) : null}
      </Section>

      <Section title={t('ws.stays.title')} id={`${ids}-stays`}>
        <RadioGroup
          label={t('ws.stays.title')}
          kind="segment"
          choices={STAYS}
          value={preservation}
          onChange={(v) => onChange(withPreservation(draft, v))}
          disabled={disabled}
          describedBy={`${ids}-stays-help`}
        />
        <p id={`${ids}-stays-help`} className={styles.help}>
          {t(`ws.stays.${preservation}_help` as WsKey)}
        </p>
      </Section>

      <section className={styles.section} aria-labelledby={`${ids}-fine`}>
        <h3 id={`${ids}-fine`} className={styles.eyebrow}>
          <button
            type="button"
            className={styles.fold}
            aria-expanded={fineOpen}
            aria-controls={`${ids}-fine-body`}
            onClick={() => setFineOpen((v) => !v)}
          >
            <span>
              {t('ws.fine.title')}
              {changed > 0 ? ` · ${t('ws.settings.changed', { n: changed })}` : ''}
            </span>
            {fineOpen ? (
              <ChevronUp size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
            ) : (
              <ChevronDown size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
            )}
          </button>
        </h3>
        <div id={`${ids}-fine-body`} hidden={!fineOpen} className={styles.section}>
          <p className={styles.help}>{t('ws.fine.help')}</p>
          {changed > 0 ? (
            <div>
              <button
                type="button"
                className={styles.linkButton}
                disabled={disabled}
                onClick={() => {
                  setSeedText('');
                  onChange(resetFineTune(draft));
                }}
              >
                {t('ws.settings.reset')}
              </button>
            </div>
          ) : null}
          <FineRow
            title={t('ws.fine.time.title')}
            help={t('ws.fine.time.auto_help')}
            choices={TIME}
            value={draft.lighting?.time_of_day ?? 'auto'}
            onChange={(v) => set({ lighting: { ...draft.lighting, time_of_day: v } })}
            disabled={disabled}
          />
          <FineRow
            title={t('ws.fine.lights.title')}
            help={t('ws.fine.lights.auto_help')}
            choices={LIGHTS}
            value={draft.lighting?.fixtures ?? 'auto'}
            onChange={(v) => set({ lighting: { ...draft.lighting, fixtures: v } })}
            disabled={disabled}
          />
          <FineRow
            title={t('ws.fine.furnishing.title')}
            help={t('ws.fine.furnishing.auto_help')}
            choices={FURNISHING}
            value={draft.furnishing ?? 'auto'}
            onChange={(v) => set({ furnishing: v })}
            disabled={disabled}
          />
          <FineRow
            title={t('ws.fine.plants.title')}
            help={t('ws.fine.plants.auto_help')}
            choices={PLANTS}
            value={draft.plants ?? 'auto'}
            onChange={(v) => set({ plants: v })}
            disabled={disabled}
          />
          <FineRow
            title={t('ws.fine.decor.title')}
            help={t('ws.fine.decor.auto_help')}
            choices={DECOR}
            value={draft.accessories ?? 'auto'}
            onChange={(v) => set({ accessories: v })}
            disabled={disabled}
          />
          <FineRow
            title={t('ws.fine.floor.title')}
            help={t('ws.fine.floor.auto_help')}
            choices={FLOOR}
            value={draft.materials?.floor ?? null}
            onChange={(v) => set({ materials: { ...draft.materials, floor: v } })}
            disabled={disabled}
            isAuto={(v) => v === null}
          />
          <FineRow
            title={t('ws.fine.walls.title')}
            help={t('ws.fine.walls.auto_help')}
            choices={WALLS}
            value={draft.materials?.walls ?? null}
            onChange={(v) => set({ materials: { ...draft.materials, walls: v } })}
            disabled={disabled}
            isAuto={(v) => v === null}
          />
          <FineRow
            title={t('ws.fine.mood.title')}
            help={t('ws.fine.mood.auto_help')}
            choices={MOOD}
            value={draft.colour_mood ?? 'auto'}
            onChange={(v) => set({ colour_mood: v })}
            disabled={disabled}
          />

          <div className={styles.fineRow}>
            <p className={styles.label}>{t('ws.fine.camera.title')}</p>
            {preservation === 'strict' ? (
              <p className={styles.help}>{t('ws.fine.camera.strict_note')}</p>
            ) : (
              <>
                <RadioGroup
                  label={t('ws.fine.camera.title')}
                  kind="segment"
                  choices={[
                    { value: 'auto', label: auto },
                    { value: 'manual', label: t('ws.fine.camera.manual') },
                  ]}
                  value={camera.mode}
                  onChange={(v) =>
                    set({ camera: v === 'auto' ? { mode: 'auto' } : MANUAL_DEFAULT })
                  }
                  disabled={disabled}
                />
                {camera.mode === 'auto' ? (
                  <p className={styles.help}>{t('ws.fine.camera.auto_help')}</p>
                ) : (
                  <CameraManual
                    camera={camera}
                    onChange={(c) => set({ camera: c })}
                    disabled={disabled}
                  />
                )}
              </>
            )}
          </div>

          <div className={styles.fineRow}>
            <p className={styles.label} id={`${ids}-concepts`}>
              {t('ws.fine.concepts.title')}
            </p>
            <ConceptsStepper
              value={effectiveConcepts(draft, cap)}
              cap={cap}
              disabled={disabled}
              labelledBy={`${ids}-concepts`}
              onChange={(n) => set({ concepts: n })}
            />
            <p className={styles.help}>
              {cap <= 1 ? t('ws.fine.concepts.fixed') : t('ws.fine.concepts.help')}
            </p>
          </div>

          {seedShown ? (
            <div className={styles.fineRow}>
              <label className={styles.label} htmlFor={`${ids}-seed`}>
                {t('ws.fine.seed.title')}
              </label>
              <div className={styles.row}>
                <input
                  id={`${ids}-seed`}
                  className={styles.seed}
                  inputMode="numeric"
                  value={seedText}
                  placeholder={t('ws.fine.seed.placeholder')}
                  aria-invalid={seed === 'invalid' || undefined}
                  aria-describedby={`${ids}-seed-help`}
                  readOnly={disabled}
                  onChange={(e) => {
                    setSeedText(e.target.value);
                    const n = parseSeed(e.target.value);
                    if (n !== 'invalid') set({ seed: n });
                  }}
                />
                <button
                  type="button"
                  className={styles.iconButton}
                  disabled={disabled}
                  onClick={() => {
                    const n = Math.floor(Math.random() * 1_000_000_000);
                    setSeedText(String(n));
                    set({ seed: n });
                  }}
                >
                  {t('ws.fine.seed.randomise')}
                </button>
              </div>
              <p
                id={`${ids}-seed-help`}
                className={seed === 'invalid' ? styles.error : styles.help}
              >
                {seed === 'invalid' ? t('ws.fine.seed.invalid') : t('ws.fine.seed.help')}
              </p>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}

function FineRow<T>({
  title,
  help,
  choices,
  value,
  onChange,
  disabled,
  isAuto = (v) => v === 'auto',
}: {
  title: string;
  help: string;
  choices: readonly Choice<T>[];
  value: T;
  onChange: (v: T) => void;
  disabled: boolean;
  isAuto?: (v: T) => boolean;
}) {
  const id = useId();
  return (
    <div className={styles.fineRow}>
      <p className={styles.label} id={id}>
        {title}
      </p>
      <RadioGroup
        label={title}
        choices={choices}
        value={value}
        onChange={onChange}
        disabled={disabled}
      />
      {isAuto(value) ? <p className={styles.help}>{help}</p> : null}
    </div>
  );
}

function ConceptsStepper({
  value,
  cap,
  disabled,
  labelledBy,
  onChange,
}: {
  value: number;
  cap: number;
  disabled: boolean;
  labelledBy: string;
  onChange: (n: number) => void;
}) {
  const fixed = cap <= 1;
  const text = value === 1 ? t('ws.fine.concepts.one') : t('ws.fine.concepts.value', { n: value });
  return (
    <div className={styles.stepper} role="group" aria-labelledby={labelledBy}>
      <button
        type="button"
        className={styles.iconButton}
        aria-label={t('ws.fine.concepts.decrease')}
        disabled={disabled || fixed || value <= 1}
        onClick={() => onChange(value - 1)}
      >
        <Minus size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
      </button>
      <span aria-live="polite">{text}</span>
      <button
        type="button"
        className={styles.iconButton}
        aria-label={t('ws.fine.concepts.increase')}
        disabled={disabled || fixed || value >= cap}
        onClick={() => onChange(value + 1)}
      >
        <Plus size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
      </button>
    </div>
  );
}

// ---- camera pickers: plan view and section view, drawn as line diagrams ------------------------

/** Where each camera point sits on the plan drawing (a 200 by 140 room outline). */
const PLAN_POINTS: Record<CameraDirection, [number, number]> = {
  front: [100, 132],
  corner_left: [14, 128],
  corner_right: [186, 128],
  left: [8, 70],
  right: [192, 70],
  back: [100, 8],
};
const HEIGHT_POINTS: Record<CameraHeight, number> = { low: 112, eye: 84, high: 44, top: 16 };

function CameraManual({
  camera,
  onChange,
  disabled,
}: {
  camera: Extract<CameraChoice, { mode: 'manual' }>;
  onChange: (c: CameraChoice) => void;
  disabled: boolean;
}) {
  const dirLabel = (d: CameraDirection) => t(`ws.fine.camera.${d}` as WsKey);
  const heightLabel = (h: CameraHeight) => t(`ws.fine.camera.${h}` as WsKey);
  const [cx, cy] = PLAN_POINTS[camera.direction];
  const hy = HEIGHT_POINTS[camera.height];
  return (
    <>
      <div className={styles.picker}>
        <p className={styles.label}>{t('ws.fine.camera.direction')}</p>
        <p className={styles.pickerHelp}>{t('ws.fine.camera.direction_help')}</p>
        <svg
          className={styles.pickerDrawing}
          viewBox="0 0 200 140"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        >
          <rect x="20" y="20" width="160" height="100" />
          {/* door on the left wall, window on the back wall */}
          <path d="M20 60 v24 M20 60 a24 24 0 0 1 24 24" />
          <path d="M80 20 h40 M80 23 h40" />
          {(Object.keys(PLAN_POINTS) as CameraDirection[]).map((d) => (
            <circle key={d} cx={PLAN_POINTS[d][0]} cy={PLAN_POINTS[d][1]} r="4" />
          ))}
          <circle cx={cx} cy={cy} r="6" fill="currentColor" />
          <path d={`M${cx} ${cy} L100 70`} strokeDasharray="4 3" />
        </svg>
        <RadioGroup
          label={t('ws.fine.camera.direction')}
          kind="point"
          choices={DIRECTIONS.map((d) => ({ value: d, label: dirLabel(d) }))}
          value={camera.direction}
          onChange={(d) => onChange({ ...camera, direction: d })}
          disabled={disabled}
        />
        <p className={styles.pickerHelp}>
          {camera.direction === 'front'
            ? t('ws.fine.camera.front_help')
            : t('ws.fine.camera.invented')}
        </p>
        <p className="visually-hidden">
          {t('ws.fine.camera.plan_alt', { name: dirLabel(camera.direction) })}
        </p>
      </div>
      <div className={styles.picker}>
        <p className={styles.label}>{t('ws.fine.camera.height')}</p>
        <p className={styles.pickerHelp}>{t('ws.fine.camera.height_help')}</p>
        <svg
          className={styles.pickerDrawing}
          viewBox="0 0 200 130"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        >
          <path d="M10 10 H190 M10 124 H190 M30 10 V124" />
          {(Object.keys(HEIGHT_POINTS) as CameraHeight[]).map((h) => (
            <circle key={h} cx="60" cy={HEIGHT_POINTS[h]} r="4" />
          ))}
          <circle cx="60" cy={hy} r="6" fill="currentColor" />
          <path d={`M60 ${hy} L170 ${camera.height === 'top' ? 110 : 80}`} strokeDasharray="4 3" />
        </svg>
        <RadioGroup
          label={t('ws.fine.camera.height')}
          kind="point"
          choices={HEIGHTS.map((h) => ({ value: h, label: heightLabel(h) }))}
          value={camera.height}
          onChange={(h) => onChange({ ...camera, height: h })}
          disabled={disabled}
        />
        <p className="visually-hidden">
          {t('ws.fine.camera.section_alt', { name: heightLabel(camera.height) })}
        </p>
      </div>
      <div className={styles.fineRow}>
        <p className={styles.label}>{t('ws.fine.camera.lens')}</p>
        <RadioGroup
          label={t('ws.fine.camera.lens')}
          choices={LENSES.map((l) => ({ value: l, label: t(`ws.fine.camera.${l}` as WsKey) }))}
          value={camera.lens}
          onChange={(l) => onChange({ ...camera, lens: l })}
          disabled={disabled}
        />
      </div>
    </>
  );
}
