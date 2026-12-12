'use client';

import type { PlanFinding, PlanFurniture, PlanScene } from '@tatva/contracts';
import {
  EMPTY_SELECTION,
  FURNITURE_RESIZE_MAX_MM,
  FURNITURE_RESIZE_MIN_MM,
  furnitureBadge,
  generatorFor,
  partDisplayName,
  type PartAxis,
  type PartParamField,
  partMeasure,
  partParamFields,
  partParamProblem,
  paramsDriving,
  type PlanCommand,
  type SelectionItem,
  type SelectionSet,
} from '@tatva/design';
import { Icon } from '@tatva/icons/web';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { len, parseTypedLength, type Units } from '../format';
import { PieceChecks } from '../PartChecks';
import studio from '../studio.module.css';
import {
  fixedSize,
  INSPECTOR_COPY as C,
  paramLabel,
  QUARTER_TURNS,
  rangeWords,
  refusalOf,
  sourceWords,
} from './inspector3d';
import styles from './inspector3d.module.css';
import { MaterialsPanel } from './MaterialsPanel';
import { OPS_COPY, opsSummary } from './part-ops';

type Run = (c: PlanCommand | PlanCommand[]) => void;

/** What a typed field reads back: a value to send, or the reason it is refused. */
type Parsed<T> = { value: T } | { problem: string };

/**
 * One typed field: applies on Enter or when it loses focus, never per keystroke (doc 23 4.3).
 * `onCommit` returns the reason a value is refused (nothing is sent then), or null once sent. The
 * same text is never sent twice, so Enter followed by leaving the field is one change.
 */
function TypedField<T>({
  label,
  shown,
  parse,
  onCommit,
  disabled = false,
  placeholder,
  testId,
}: {
  label: string;
  shown: string;
  parse: (text: string) => Parsed<T> | null;
  onCommit: (value: T) => string | null;
  disabled?: boolean;
  placeholder?: string;
  testId?: string;
}) {
  const id = useId();
  const [text, setText] = useState(shown);
  const [prev, setPrev] = useState(shown);
  const [problem, setProblem] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  if (prev !== shown) {
    // The plan changed underneath (undo, a drag, a change in 2D): show the new value.
    setPrev(shown);
    setText(shown);
    setProblem(null);
    setSent(null);
  }
  const commit = () => {
    if (text.trim() === shown.trim()) {
      setProblem(null);
      return;
    }
    if (text === sent) return;
    const p = parse(text);
    if (p === null) {
      setProblem(null);
      return;
    }
    if ('problem' in p) {
      setProblem(p.problem);
      return;
    }
    const refused = onCommit(p.value);
    setProblem(refused);
    if (!refused) setSent(text);
  };
  return (
    <label className={styles.field}>
      <span>{label}</span>
      <input
        className={`${studio.input} ${problem ? studio.inputError : ''}`}
        value={text}
        inputMode="decimal"
        disabled={disabled}
        placeholder={placeholder}
        data-testid={testId}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${id}-problem` : undefined}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          }
        }}
      />
      {problem ? (
        <span id={`${id}-problem`} className={studio.error} role="alert">
          {problem}
        </span>
      ) : null}
    </label>
  );
}

/** A value shown for reading (view only, locked or fixed size). */
function ReadValue({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div className={styles.field}>
      <span>{label}</span>
      <span className={styles.value} data-testid={testId}>
        {value}
      </span>
    </div>
  );
}

/** Lengths in the person's units, sent as integer mm; a range is checked before anything is sent. */
function lengthParser(label: string, units: Units, min: number | null, max: number | null) {
  return (text: string): Parsed<number> | null => {
    if (!text.trim()) return null;
    const mm = parseTypedLength(text, units);
    if (mm === null) return { problem: C.unreadable(label, units) };
    const v = Math.round(mm);
    if ((min !== null && v < min) || (max !== null && v > max))
      return { problem: C.range(label, rangeWords(min ?? 0, max ?? v, units, 'mm')) };
    return { value: v };
  };
}

/** A family param's field, by its unit; the family's range is checked first (`partParamProblem`). */
function ParamField({
  field,
  units,
  disabled,
  readOnly,
  send,
}: {
  field: PartParamField;
  units: Units;
  disabled: boolean;
  readOnly: boolean;
  send: (key: string, value: number | string) => string | null;
}) {
  const label = paramLabel(field);
  const shown =
    field.value === null
      ? ''
      : field.unit === 'mm'
        ? len(Number(field.value), units)
        : String(field.value);
  if (readOnly)
    return (
      <ReadValue label={label} value={shown || C.auto} testId={`inspector-param-${field.key}`} />
    );
  if (field.unit === 'choice')
    return (
      <label className={styles.field}>
        <span>{label}</span>
        <select
          className={studio.select}
          value={String(field.value ?? '')}
          disabled={disabled}
          data-testid={`inspector-param-${field.key}`}
          onChange={(e) => send(field.key, e.target.value)}
        >
          {(field.choices ?? []).map((c) => (
            <option key={c} value={c}>
              {c.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
      </label>
    );
  const parse =
    field.unit === 'mm'
      ? lengthParser(label, units, field.min, field.max)
      : (text: string): Parsed<number> | null => {
          const t = text.trim();
          if (!t) return null;
          if (!/^\d+$/.test(t)) return { problem: C.notWhole(label) };
          const v = Number(t);
          return partParamProblem(field, v) === 'out_of_range'
            ? {
                problem: C.range(label, rangeWords(field.min ?? 0, field.max ?? v, units, 'count')),
              }
            : { value: v };
        };
  return (
    <TypedField
      label={label}
      shown={shown}
      parse={parse}
      disabled={disabled}
      testId={`inspector-param-${field.key}`}
      {...(field.value === null ? { placeholder: C.auto } : {})}
      onCommit={(v) => send(field.key, v)}
    />
  );
}

/** The sizes a part can take directly: one axis driven by exactly one family param. */
function partAxes(f: PlanFurniture, partId: string): PartAxis[] {
  const spec = f.part_spec;
  if (!spec) return [];
  try {
    const gen = generatorFor(spec.family, spec.family_version);
    return (['x', 'y', 'z'] as const).filter(
      (axis) => paramsDriving(gen, partId, { axis, measure: 'size' }).length === 1,
    );
  } catch {
    return [];
  }
}

const AXIS_LABEL: Record<PartAxis, string> = { x: C.width, y: C.depth, z: C.height };

/** AHS-P05.5: a request to show one piece's checks (a new object each time a tag is pressed). */
export interface ShowChecks {
  id: string;
}

/**
 * AHS-P05.4 (doc 23 section 5.5): the selected piece, or a part of it, in the 3D editor's
 * inspector. Every committed field is one command through the editor's own `run` (one undo step,
 * 2D and 3D update at once). A change is tried on a copy of the plan first (`refusalOf`), so the
 * engine's own checks refuse it with their reason before anything is sent; a value is never
 * clamped. Simple: size, turn, finish, remove. Professional adds position, every family
 * parameter, part sizes, lock and source. Locked pieces and view-only plans show values only.
 */
export function PieceInspector3D({
  plan,
  furnitureId,
  partId = null,
  findings,
  units,
  run,
  pro,
  viewOnly,
  onRemoved,
  showChecks = null,
}: {
  plan: PlanScene;
  furnitureId: string;
  partId?: string | null;
  findings: readonly PlanFinding[];
  units: Units;
  run: Run;
  pro: boolean;
  viewOnly: boolean;
  onRemoved: () => void;
  /** AHS-P05.5: a clearance tag was pressed for this piece: bring its checks into view. */
  showChecks?: ShowChecks | null;
}) {
  const checksRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!showChecks || showChecks.id !== furnitureId) return;
    const el = checksRef.current;
    el?.scrollIntoView?.({ block: 'nearest' });
    el?.focus({ preventScroll: true });
  }, [showChecks, furnitureId]);
  const f = plan.furniture.find((x) => x.id === furnitureId);
  if (!f) return <p className={studio.muted}>That piece is gone.</p>;
  const spec = f.part_spec;
  const fields = spec ? partParamFields(spec) : [];
  const locked = f.locked;
  const readOnly = viewOnly || locked;
  const fixed = fixedSize(f);
  /** Tries the change, then sends it as one step; returns the reason when it is refused. */
  const send = (cmd: PlanCommand): string | null => {
    const why = refusalOf(plan, [cmd], fields);
    if (why) return why;
    run(cmd);
    return null;
  };
  const sendParam = (key: string, value: number | string): string | null =>
    send({ type: 'edit_part_params', furniture_id: f.id, params: { [key]: value } });
  const sideField = (side: 'width' | 'depth' | 'height') => fields.find((x) => x.side === side);

  // Size: a modelled piece sizes through its family's own params; a plain piece is resized.
  const sizeRow = (side: 'width' | 'depth' | 'height', mm: number): ReactNode => {
    const label = C[side];
    const testId = `inspector-${side}`;
    const param = spec ? sideField(side) : undefined;
    // A plain piece has no height command (`resize_furniture` takes width and depth only).
    if (readOnly || fixed || (spec && !param) || (!spec && side === 'height'))
      return <ReadValue key={side} label={label} value={len(mm, units)} testId={testId} />;
    if (param)
      return (
        <ParamField
          key={side}
          field={param}
          units={units}
          disabled={false}
          readOnly={false}
          send={sendParam}
        />
      );
    return (
      <TypedField
        key={side}
        label={label}
        shown={len(mm, units)}
        testId={testId}
        parse={lengthParser(label, units, FURNITURE_RESIZE_MIN_MM, FURNITURE_RESIZE_MAX_MM)}
        onCommit={(v) =>
          send({
            type: 'resize_furniture',
            id: f.id,
            width_mm: side === 'width' ? v : f.size.width_mm,
            depth_mm: side === 'depth' ? v : f.size.depth_mm,
          })
        }
      />
    );
  };

  const part = partId && spec ? spec.parts.find((p) => p.id === partId) : undefined;
  const mine = findings.filter((x) => x.element_ids.includes(f.id));
  const otherParams = fields.filter((x) => x.side === null);
  const pieceItem: SelectionItem = part
    ? { kind: 'part', id: f.id, part_id: part.id }
    : { kind: 'furniture', id: f.id };

  return (
    <div className={styles.inspector} data-testid="inspector3d-piece">
      <div className={styles.actions}>
        <span className={styles.tag} data-testid="inspector3d-badge">
          {furnitureBadge(f)}
        </span>
        {locked ? (
          <span className={styles.tag} data-testid="inspector3d-locked">
            <Icon name="locked" size={16} />
            {C.locked}
          </span>
        ) : null}
      </div>
      {locked && !viewOnly ? <p className={studio.caption}>{C.lockedHint}</p> : null}

      <fieldset className={styles.group}>
        <legend className={styles.legend}>{C.size}</legend>
        <div className={styles.pair}>
          {sizeRow('width', f.size.width_mm)}
          {sizeRow('depth', f.size.depth_mm)}
          {spec || pro ? sizeRow('height', f.size.height_mm) : null}
        </div>
        {fixed ? (
          <span className={styles.tag} data-testid="inspector3d-fixed">
            {sourceWords(f)}
          </span>
        ) : !readOnly ? (
          <p className={studio.caption}>{C.apply}</p>
        ) : null}
      </fieldset>

      <fieldset className={styles.group}>
        <legend className={styles.legend}>{C.turn}</legend>
        {readOnly ? (
          <span className={styles.value}>{C.turnTo(f.rotation_deg)}</span>
        ) : (
          <div className={styles.turns}>
            {QUARTER_TURNS.map((deg) => (
              <button
                key={deg}
                type="button"
                className={studio.btn}
                aria-pressed={f.rotation_deg === deg}
                aria-label={C.turnTo(deg)}
                onClick={() =>
                  f.rotation_deg !== deg &&
                  send({ type: 'rotate_furniture', id: f.id, rotation_deg: deg })
                }
              >
                {`${deg}°`}
              </button>
            ))}
          </div>
        )}
      </fieldset>

      {/* Doc 23 section 3 and the D-NS-04 brief: Simple has typed X and Y too. */}
      <fieldset className={styles.group}>
        <legend className={styles.legend}>{C.position}</legend>
        <div className={styles.pair}>
          {readOnly ? (
            <>
              <ReadValue label={C.x} value={len(f.x_mm, units)} testId="inspector-x" />
              <ReadValue label={C.y} value={len(f.y_mm, units)} testId="inspector-y" />
            </>
          ) : (
            <>
              <TypedField
                label={C.x}
                shown={len(f.x_mm, units)}
                testId="inspector-x"
                parse={lengthParser(C.x, units, null, null)}
                onCommit={(v) =>
                  send({ type: 'move_furniture', id: f.id, to: { x_mm: v, y_mm: f.y_mm } })
                }
              />
              <TypedField
                label={C.y}
                shown={len(f.y_mm, units)}
                testId="inspector-y"
                parse={lengthParser(C.y, units, null, null)}
                onCommit={(v) =>
                  send({ type: 'move_furniture', id: f.id, to: { x_mm: f.x_mm, y_mm: v } })
                }
              />
            </>
          )}
        </div>
      </fieldset>

      {part ? (
        <fieldset className={styles.group} data-testid="inspector3d-part">
          <legend className={styles.legend}>{`${C.part}: ${partDisplayName(part.id)}`}</legend>
          {pro ? (
            <div className={styles.pair}>
              {(['x', 'y', 'z'] as const).map((axis) => {
                const mm = partMeasure(part, axis, 'size');
                if (mm === null) return null;
                const label = AXIS_LABEL[axis];
                return readOnly || !partAxes(f, part.id).includes(axis) ? (
                  <ReadValue key={axis} label={label} value={len(mm, units)} />
                ) : (
                  <TypedField
                    key={axis}
                    label={label}
                    shown={len(mm, units)}
                    testId={`inspector-part-${axis}`}
                    parse={lengthParser(label, units, 0, null)}
                    onCommit={(v) =>
                      send({
                        type: 'set_part_dimension',
                        furniture_id: f.id,
                        part_id: part.id,
                        axis,
                        value_mm: v,
                      })
                    }
                  />
                );
              })}
            </div>
          ) : null}
        </fieldset>
      ) : null}

      {pro && otherParams.length ? (
        <fieldset className={styles.group} data-testid="inspector3d-params">
          <legend className={styles.legend}>{C.parameters}</legend>
          <div className={styles.pair}>
            {otherParams.map((x) => (
              <ParamField
                key={x.key}
                field={x}
                units={units}
                disabled={false}
                readOnly={readOnly}
                send={sendParam}
              />
            ))}
          </div>
        </fieldset>
      ) : null}

      {/* AHS-P05.6 (doc 23 5.7): the piece's modelling operations, changed in the Operations tab. */}
      {pro && spec ? (
        <ReadValue
          label={C.modifiers}
          value={opsSummary(f, units).join('; ') || OPS_COPY.nothingApplied}
          testId="inspector-modifiers"
        />
      ) : null}
      {pro && spec && !readOnly ? <p className={studio.caption}>{C.modifiersHint}</p> : null}

      {pro ? <ReadValue label={C.source} value={sourceWords(f)} testId="inspector-source" /> : null}
      {/* Lock in Professional; in Simple only to unlock a locked piece (no other way there). */}
      {(pro || locked) && !viewOnly ? (
        <label className={studio.row}>
          <input
            type="checkbox"
            checked={locked}
            onChange={(e) =>
              run({ type: 'set_furniture_lock', id: f.id, locked: e.target.checked })
            }
          />
          <span>{C.lock}</span>
        </label>
      ) : null}

      {/* AHS-P05.7: the piece's finishes (its parts), linked to the finish schedule. */}
      <MaterialsPanel
        plan={plan}
        item={pieceItem}
        units={units}
        run={run}
        pro={pro}
        readOnly={readOnly}
      />

      {readOnly ? null : (
        <div className={styles.actions}>
          <button
            type="button"
            className={studio.btnGhost}
            onClick={() => {
              if (!send({ type: 'remove_furniture', id: f.id })) onRemoved();
            }}
          >
            {C.remove}
          </button>
        </div>
      )}

      <section
        aria-label={C.checks}
        className={styles.group}
        ref={checksRef}
        tabIndex={-1}
        data-testid="inspector3d-checks"
      >
        <h3 className={studio.h3}>{C.checks}</h3>
        {mine.length ? (
          <ul className={studio.list}>
            {mine.map((x, i) => (
              <li
                key={i}
                className={`${studio.finding} ${x.severity === 'error' ? studio.sevError : x.severity === 'warning' ? studio.sevWarning : studio.sevInfo}`}
              >
                {x.message}
              </li>
            ))}
          </ul>
        ) : (
          <p className={studio.caption}>{C.noChecks}</p>
        )}
        {/* AHS-P03.3: a modelled piece's part checks, read only, behind `part_model`. */}
        <PieceChecks plan={plan} id={f.id} />
      </section>
    </div>
  );
}

/**
 * Two or more pieces: the shared size, "Mixed" where they differ. A typed width or depth sets it on
 * every selected plain piece as one change (one undo step); modelled pieces size through their
 * own params, so a mixed set with them is shown for reading.
 */
export function SharedPieceSize({
  plan,
  ids,
  units,
  run,
  viewOnly,
}: {
  plan: PlanScene;
  ids: readonly string[];
  units: Units;
  run: Run;
  viewOnly: boolean;
}) {
  const pieces = plan.furniture.filter((x) => ids.includes(x.id));
  if (pieces.length < 2) return null;
  const editable = !viewOnly && pieces.every((x) => !x.locked && !x.part_spec && !fixedSize(x));
  const shared = (side: 'width_mm' | 'depth_mm') => {
    const values = new Set(pieces.map((x) => x.size[side]));
    return values.size === 1 ? len(pieces[0]!.size[side], units) : '';
  };
  const field = (side: 'width_mm' | 'depth_mm', label: string) => {
    const shown = shared(side);
    if (!editable) return <ReadValue key={side} label={label} value={shown || C.mixed} />;
    return (
      <TypedField
        key={side}
        label={label}
        shown={shown}
        placeholder={C.mixed}
        parse={lengthParser(label, units, FURNITURE_RESIZE_MIN_MM, FURNITURE_RESIZE_MAX_MM)}
        onCommit={(v) => {
          const cmds: PlanCommand[] = pieces.map((x) => ({
            type: 'resize_furniture',
            id: x.id,
            width_mm: side === 'width_mm' ? v : x.size.width_mm,
            depth_mm: side === 'depth_mm' ? v : x.size.depth_mm,
          }));
          const why = refusalOf(plan, cmds);
          if (why) return why;
          run(cmds);
          return null;
        }}
      />
    );
  };
  return (
    <fieldset className={styles.group} data-testid="inspector3d-shared">
      <legend className={styles.legend}>{C.size}</legend>
      <div className={styles.pair}>
        {field('width_mm', C.width)}
        {field('depth_mm', C.depth)}
      </div>
      {editable ? <p className={studio.caption}>{C.multiHint}</p> : null}
    </fieldset>
  );
}

/**
 * AHS-P05.4: the 3D editor's "Details" body for the current selection. A piece or a part gets
 * `PieceInspector3D`; two or more items reuse Plan Studio's own `Inspector` (its `MultiPanel`)
 * with the shared piece size above it; any other single item (a room, a wall) reuses the same
 * `Inspector` in Professional and points to the 2D plan in Simple. Viewers never get the 2D
 * inspector's edit controls.
 */
export function ObjectInspector3D({
  plan,
  selection,
  findings,
  units,
  run,
  pro,
  viewOnly,
  onSelect,
  onBack,
  inspector,
  showChecks = null,
}: {
  plan: PlanScene;
  selection: SelectionSet;
  findings: readonly PlanFinding[];
  units: Units;
  run: Run;
  pro: boolean;
  viewOnly: boolean;
  onSelect: (s: SelectionSet) => void;
  onBack: () => void;
  /** Plan Studio's own `Inspector` for this selection (reused, never forked). */
  inspector: ReactNode;
  /** AHS-P05.5: the piece whose checks a pressed clearance tag asks to show. */
  showChecks?: ShowChecks | null;
}) {
  const items = selection.items;
  if (!items.length) return <p className={studio.caption}>{viewOnly ? C.noneViewOnly : C.none}</p>;
  if (items.length > 1) {
    const ids = items.filter((x) => x.kind === 'furniture').map((x) => x.id);
    return (
      <div className={styles.inspector}>
        <SharedPieceSize plan={plan} ids={ids} units={units} run={run} viewOnly={viewOnly} />
        {viewOnly ? null : inspector}
      </div>
    );
  }
  const it = items[0]!;
  if (it.kind === 'furniture' || it.kind === 'part')
    return (
      <PieceInspector3D
        key={`${it.id}:${it.kind === 'part' ? (it.part_id ?? '') : ''}`}
        plan={plan}
        furnitureId={it.id}
        partId={it.kind === 'part' ? (it.part_id ?? null) : null}
        findings={findings}
        units={units}
        run={run}
        pro={pro}
        viewOnly={viewOnly}
        onRemoved={() => onSelect(EMPTY_SELECTION)}
        showChecks={showChecks}
      />
    );
  // AHS-P05.7: a room's finishes (Simple: floor and walls; Professional: ceiling and wall faces
  // too), linked to the finish schedule. Anything else gets nothing here.
  const materials =
    it.kind === 'room' ? (
      <MaterialsPanel
        key={it.id}
        plan={plan}
        item={it}
        units={units}
        run={run}
        pro={pro}
        readOnly={viewOnly}
      />
    ) : null;
  if (viewOnly)
    return (
      <div className={styles.inspector}>
        {materials}
        <p className={studio.caption}>{C.elsewhereViewOnly}</p>
      </div>
    );
  if (pro)
    return (
      <div className={styles.inspector}>
        {materials}
        {inspector}
      </div>
    );
  return (
    <div className={styles.inspector}>
      {materials}
      <p className={studio.caption}>{it.kind === 'room' ? C.elsewhereRoom : C.elsewhere}</p>
      <button type="button" className={studio.btn} onClick={onBack}>
        {C.elsewhereAction}
      </button>
    </div>
  );
}
