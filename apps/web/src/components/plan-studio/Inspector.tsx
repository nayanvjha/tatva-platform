'use client';

import {
  type Facing,
  type PlanFinding,
  type PlanScene,
  type PlanSource,
  RoomType,
} from '@tatva/contracts';
import {
  simpleFinishes,
  type PlanAnalysis,
  isUnscaledEstimate,
  levelUnderlay,
  type PlanCommand,
  parseLength,
  selectionSummary,
  type SelectionSet,
  selectOne,
  singleItem,
  stateOfSource,
  UNSCALED_CHECKED_NOTE,
  EMPTY_SELECTION,
  dimensionGeom,
  isAxisRectangle,
  layerState,
  NOTE_TEXT_MAX,
  lockedMessage,
  roomSides,
  wallAngleDeg,
  COLUMN_MAX_MM,
  COLUMN_MIN_MM,
  COLUMN_NOTE,
  WALL_TYPE_ORDER,
  WALL_TYPES,
  wallTypeThickness,
  planCityId,
  roomSizeGuide,
  typologyTargetMm2,
} from '@tatva/design';
import type { WallKind } from '@tatva/contracts';
import type { RoomSizePrefs } from './prefs';
import { useState } from 'react';
import {
  area,
  len,
  lenBoth,
  parseAngle,
  parseTypedLength,
  ROOM_TYPE_LABEL,
  SOURCE_HELP,
  SOURCE_LABEL,
  type Units,
} from './format';
import { AddFurnitureEntry, FurniturePanel } from './FurniturePanels';
import { SitePanel } from './SitePanel';
import { useCatalogueFinishes } from './real-products';
import { RoomDadoField, WallFaceFinishFields } from './FinishFields';
import { CeilingHeightField } from './CeilingHeightField';
import { OpenInRoomDesigner, type RoomDesignerAccess } from './account/OpenInRoomDesigner';
import { KitchenLayoutCards, WET_NOTE, WetAreasToggle } from './WetAreasPanel';
import { KitchenConfigurator } from './KitchenConfigurator';
import { WardrobeConfigurator } from './WardrobeConfigurator';
import type { KitchenPick } from './wet-overlay';
import styles from './studio.module.css';

/** A length field that accepts mm, cm, m, ft and in ("3.6 m", "11 ft 10 in") and applies on Enter
 * or when it loses focus. */
export function LengthField({
  label,
  mm,
  onCommit,
  min = 1,
}: {
  label: string;
  mm: number;
  onCommit: (v: number) => void;
  min?: number;
}) {
  const [text, setText] = useState(String(mm));
  const [bad, setBad] = useState(false);
  const [prev, setPrev] = useState(mm);
  if (prev !== mm) {
    // The plan changed underneath (undo, a drag): show the new value.
    setPrev(mm);
    setText(String(Math.round(mm)));
  }
  const commit = () => {
    const v = parseLength(text);
    if (v === null || v < min) {
      setBad(true);
      return;
    }
    setBad(false);
    if (v !== Math.round(mm)) onCommit(v);
  };
  return (
    <label className={styles.field}>
      <span>{label}</span>
      <input
        className={`${styles.input} ${bad ? styles.inputError : ''}`}
        value={text}
        inputMode="decimal"
        aria-invalid={bad}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
      {bad ? (
        <span className={styles.error}>Type a length such as 3600, 3.6 m or 11 ft 10 in.</span>
      ) : null}
    </label>
  );
}

/** DS-002-A: a length traced or checked on a plan image with no scale. */
const UNSCALED_HELP =
  'Traced or checked on an image with no scale. Set the scale to make this length measured.';

function Provenance({ source, unscaled = false }: { source: PlanSource; unscaled?: boolean }) {
  const state = stateOfSource(source);
  return (
    <span className={styles.prov} title={unscaled ? UNSCALED_HELP : SOURCE_HELP[source]}>
      <span className={`${styles.dot} ${styles[`dot_${state}`] ?? ''}`} aria-hidden="true" />
      {unscaled ? 'Estimate (no scale)' : SOURCE_LABEL[source]}
    </span>
  );
}

export function Inspector({
  plan,
  analysis,
  selection: set,
  findings,
  units,
  run,
  onSelect: onSelectSet,
  onRotate = () => {},
  onDuplicate = () => {},
  onDelete = () => {},
  snapBack = false,
  onSnapBack = () => {},
  roomSizes = { all: false, rooms: {} },
  onRoomSizes = () => {},
  showSite = true,
  onShowSite = () => {},
  wetOverlay = false,
  onWetOverlay = () => {},
  kitchenPick = null,
  onKitchenPick = () => {},
  roomDesigner = null,
  ceilings = false,
  modules = false,
  readOnly = false,
}: {
  plan: PlanScene;
  analysis: PlanAnalysis;
  selection: SelectionSet;
  findings: PlanFinding[];
  units: Units;
  run: (c: PlanCommand | PlanCommand[]) => void;
  onSelect: (s: SelectionSet) => void;
  /** DS-028 selection actions (quarter turns: 1 is clockwise). */
  onRotate?: (quarterTurns: number) => void;
  onDuplicate?: () => void;
  onDelete?: () => void;
  /** "Undo moves that cut off a room", kept on this device. */
  snapBack?: boolean;
  onSnapBack?: (on: boolean) => void;
  /** Automatic room sizes, on this device (DS-029). */
  roomSizes?: RoomSizePrefs;
  onRoomSizes?: (next: RoomSizePrefs) => void;
  /** DS-018: the Site layer on the drawing. */
  showSite?: boolean;
  onShowSite?: (on: boolean) => void;
  /** DS-052: the "Wet areas" overlay and the kitchen layout card shown on the canvas. */
  wetOverlay?: boolean;
  onWetOverlay?: (on: boolean) => void;
  kitchenPick?: KitchenPick | null;
  onKitchenPick?: (pick: KitchenPick | null) => void;
  /** EC-012 stage 1 (DS-037): open a room in the phone room designer; null when sign-in is off. */
  roomDesigner?: RoomDesignerAccess | null;
  /** G-22 (`features.plan_ceilings`): the room's own ceiling height field. */
  ceilings?: boolean;
  /** Scenario 2 W3.03 (`features.plan_modules`): the kitchen cabinet configurator. */
  modules?: boolean;
  /** A viewer reads the cabinets without edit controls. */
  readOnly?: boolean;
}) {
  // Scenario 2 W0.06 (AS-3): the Style finishes read the catalogue finishes by slug.
  const finishes = useCatalogueFinishes();
  // Single-item panels are PS-1's; two or more items get the summary panel (DS-028).
  const selection = singleItem(set);
  const onSelect = (s: typeof selection) => onSelectSet(s ? selectOne(s) : EMPTY_SELECTION);
  // DS-006: the plan image lives on a level; the editor shows the lowest level.
  const underlay = levelUnderlay(plan);
  const mine = (id: string) => findings.filter((f) => f.element_ids.includes(id));
  const findingList = (id: string) =>
    mine(id).length ? (
      <ul className={styles.list}>
        {mine(id).map((f, i) => (
          <li
            key={i}
            className={`${styles.finding} ${f.severity === 'error' ? styles.sevError : f.severity === 'warning' ? styles.sevWarning : styles.sevInfo}`}
          >
            {f.message}
          </li>
        ))}
      </ul>
    ) : (
      <p className={styles.caption}>No findings here.</p>
    );

  if (set.items.length > 1) {
    return (
      <MultiPanel
        plan={plan}
        set={set}
        findings={findings}
        units={units}
        run={run}
        onRotate={onRotate}
        onDuplicate={onDuplicate}
        onDelete={onDelete}
      />
    );
  }

  // BF-090: a selected furniture piece (only drawn and picked while furniture is switched on).
  if (selection?.kind === 'furniture') {
    return (
      <FurniturePanel
        plan={plan}
        id={selection.id}
        units={units}
        findings={findings}
        run={run}
        onDone={() => onSelect(null)}
      />
    );
  }

  if (selection?.kind === 'room') {
    const g = analysis.rooms.find((r) => r.room.id === selection.id);
    if (!g) return <p className={styles.muted}>That room is gone.</p>;
    const room = g.room;
    return (
      <div className={styles.panel}>
        <h2 className={styles.h2}>Room</h2>
        <label className={styles.field}>
          <span>Name</span>
          <input
            className={styles.input}
            defaultValue={room.name}
            key={room.id + room.name}
            maxLength={40}
            onBlur={(e) =>
              e.target.value.trim() &&
              e.target.value !== room.name &&
              run({ type: 'update_room', id: room.id, name: e.target.value })
            }
          />
        </label>
        <label className={styles.field}>
          <span>Type</span>
          <select
            className={styles.select}
            value={room.type}
            onChange={(e) =>
              run({ type: 'update_room', id: room.id, room_type: e.target.value as RoomType })
            }
          >
            {RoomType.options.map((t) => (
              <option key={t} value={t}>
                {ROOM_TYPE_LABEL[t]}
              </option>
            ))}
          </select>
        </label>
        {ceilings ? (
          <CeilingHeightField
            key={room.id}
            value={room.ceiling_height_mm}
            fallbackMm={plan.wall_height.value_mm}
            units={units}
            onCommit={(mm) => run({ type: 'update_room', id: room.id, ceiling_height_mm: mm })}
          />
        ) : null}
        <RoomDadoField key={`dado-${room.id}`} room={room} finishes={finishes} run={run} />
        {g.polygon ? (
          <table className={styles.table}>
            <tbody>
              <tr>
                <th scope="row">Floor area inside the walls</th>
                <td className={styles.num}>{area(g.net_area_mm2, units)}</td>
              </tr>
              <tr>
                <th scope="row">To wall centres</th>
                <td className={styles.num}>{area(g.area_mm2, units)}</td>
              </tr>
              <tr>
                <th scope="row">Least width</th>
                <td className={styles.num}>{len(g.least_width_mm, units)}</td>
              </tr>
            </tbody>
          </table>
        ) : (
          <p className={styles.error}>Not closed by walls yet. Draw the missing wall.</p>
        )}
        {g.polygon ? (
          <p className={styles.caption}>
            {g.area_exact
              ? `Measured inside the wall faces${g.column_area_mm2 > 0 ? ', less the columns standing in the room' : ''}.`
              : 'Approximate: the walls are thicker than this room allows, so this is the centre-line area less half of each wall.'}
          </p>
        ) : null}
        <SizeGuide plan={plan} type={room.type} units={units} />
        {room.type === 'kitchen' ? (
          <KitchenLayoutCards
            plan={plan}
            analysis={analysis}
            roomId={room.id}
            units={units}
            pick={kitchenPick?.roomId === room.id ? kitchenPick.kind : null}
            onPick={(kind) => onKitchenPick(kind ? { roomId: room.id, kind } : null)}
          />
        ) : null}
        {room.type === 'bedroom' && modules ? (
          <WardrobeConfigurator
            plan={plan}
            analysis={analysis}
            roomId={room.id}
            units={units}
            run={run}
            readOnly={readOnly}
          />
        ) : null}
        {room.type === 'kitchen' && modules ? (
          <KitchenConfigurator
            plan={plan}
            analysis={analysis}
            roomId={room.id}
            pick={kitchenPick?.roomId === room.id ? kitchenPick.kind : null}
            units={units}
            run={run}
            readOnly={readOnly}
          />
        ) : null}
        {room.type === 'bathroom' || room.type === 'kitchen' || room.type === 'utility' ? (
          <p className={styles.caption} data-testid="wet-note">
            {WET_NOTE}
          </p>
        ) : null}
        <RoomSides analysis={analysis} roomId={room.id} units={units} run={run} />
        <p className={styles.caption}>
          {isAxisRectangle(g)
            ? 'Drag the room, or use the arrow keys (Shift for ten steps), to move it; neighbours give or take.'
            : 'Drag works for rectangular rooms set square to the sheet for now; stretch the sides instead.'}
        </p>
        {g.polygon ? (
          <label className={styles.row}>
            <input
              type="checkbox"
              checked={roomSizes.rooms[room.id] ?? roomSizes.all}
              onChange={(e) =>
                onRoomSizes({
                  ...roomSizes,
                  rooms: { ...roomSizes.rooms, [room.id]: e.target.checked },
                })
              }
            />
            <span>
              {isAxisRectangle(g) ? 'Show inside width and depth' : 'Show overall width and depth'}
            </span>
          </label>
        ) : null}
        <SelectionActions onRotate={onRotate} onDuplicate={onDuplicate} />
        <AddFurnitureEntry plan={plan} roomId={room.id} units={units} run={run} />
        <h3 className={styles.h3}>Checks</h3>
        {findingList(room.id)}
        <OpenInRoomDesigner key={room.id} roomId={room.id} access={roomDesigner} />
        <button
          type="button"
          className={styles.btnGhost}
          onClick={() => {
            run({ type: 'remove_room', id: room.id });
            onSelect(null);
          }}
        >
          Remove room label
        </button>
      </div>
    );
  }

  if (selection?.kind === 'wall') {
    const w = plan.walls.find((x) => x.id === selection.id);
    const g = w && analysis.walls.get(w.id);
    if (!w || !g) return <p className={styles.muted}>That wall is gone.</p>;
    return (
      <div className={styles.panel}>
        <h2 className={styles.h2}>Wall</h2>
        <LengthField
          label="Length (moves the far end)"
          mm={g.length_mm}
          min={100}
          onCommit={(v) =>
            run({ type: 'set_wall_length', id: w.id, length_mm: v, keep: 'a', source: 'user' })
          }
        />
        <p className={styles.caption}>{lenBoth(g.length_mm)}</p>
        <WallFaceFinishFields plan={plan} wallId={w.id} finishes={finishes} run={run} />
        <AngleField
          deg={wallAngleDeg(g)}
          onCommit={(v) => run({ type: 'set_wall_angle', id: w.id, degrees: v, keep: 'a' })}
        />
        <div className={styles.field}>
          <span>Where this length came from</span>
          <Provenance source={w.length.source} unscaled={isUnscaledEstimate(w.length)} />
          <span
            className={styles.caption}
          >{`Plus or minus ${w.length.uncertainty_mm.toLocaleString('en-IN')} mm${w.length.confidence !== null ? `, confidence ${Math.round(w.length.confidence * 100)}%` : ''}`}</span>
        </div>
        {isUnscaledEstimate(w.length) ? (
          <p className={styles.caption}>
            {w.length.note === UNSCALED_CHECKED_NOTE
              ? 'Checked. Set the scale to make this length measured.'
              : 'Set the scale to measure traced walls.'}
          </p>
        ) : w.length.source === 'extracted' || w.length.source === 'ai_estimate' ? (
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={() =>
              run(
                w.length.source === 'extracted'
                  ? { type: 'confirm_extracted', ids: [w.id] }
                  : { type: 'set_wall_source', ids: [w.id], source: 'user' },
              )
            }
          >
            I have checked this wall
          </button>
        ) : null}
        <label className={styles.field}>
          <span>Change the source</span>
          <select
            className={styles.select}
            value={w.length.source}
            onChange={(e) =>
              run({ type: 'set_wall_source', ids: [w.id], source: e.target.value as PlanSource })
            }
          >
            {(['user', 'calibrated', 'sensor', 'ai_estimate', 'extracted'] as PlanSource[]).map(
              (s) => (
                <option key={s} value={s}>
                  {SOURCE_LABEL[s]}
                </option>
              ),
            )}
            <option value="site_verified" disabled>
              Verified on site (needs a named site visit)
            </option>
          </select>
        </label>
        <LengthField
          label="Thickness"
          mm={w.thickness_mm}
          min={50}
          onCommit={(v) => run({ type: 'set_wall', id: w.id, thickness_mm: v })}
        />
        <WallTypeField
          key={w.id}
          kind={w.kind}
          thickness={w.thickness_mm}
          onChange={(kind) => run({ type: 'set_wall', id: w.id, kind })}
        />
        <div className={styles.row}>
          <button
            type="button"
            className={styles.btn}
            onClick={() =>
              run({ type: 'split_wall', id: w.id, at_mm: Math.round(g.length_mm / 2) })
            }
            disabled={g.length_mm < 300}
          >
            Split in the middle
          </button>
          <button
            type="button"
            className={styles.btn}
            onClick={() => {
              run({ type: 'remove_wall', id: w.id });
              onSelect(null);
            }}
          >
            Delete wall
          </button>
        </div>
        <p className={styles.caption}>
          Drag the wall to move it square to itself, or use the arrow keys; drag the round handles
          to move a corner.
        </p>
        <SelectionActions onRotate={onRotate} onDuplicate={onDuplicate} />
        <h3 className={styles.h3}>Checks</h3>
        {findingList(w.id)}
      </div>
    );
  }

  if (selection?.kind === 'column') {
    const c = plan.columns.find((x) => x.id === selection.id);
    if (!c) return <p className={styles.muted}>That column is gone.</p>;
    const set = (patch: { width_mm?: number; depth_mm?: number; rotation_deg?: number }) =>
      run({ type: 'set_column', id: c.id, ...patch });
    return (
      <div className={styles.panel}>
        <h2 className={styles.h2}>Column</h2>
        <p className={styles.caption}>{COLUMN_NOTE}</p>
        <div className={styles.grid2}>
          <LengthField
            label="Width"
            mm={c.width_mm}
            min={COLUMN_MIN_MM}
            onCommit={(v) => set({ width_mm: v })}
          />
          <LengthField
            label="Depth"
            mm={c.depth_mm}
            min={COLUMN_MIN_MM}
            onCommit={(v) => set({ depth_mm: v })}
          />
        </div>
        <p className={styles.caption}>
          {`Sizes from ${COLUMN_MIN_MM} to ${COLUMN_MAX_MM.toLocaleString('en-IN')} mm, as you give them.`}
        </p>
        <AngleField
          label="Turn in degrees (about the centre)"
          help="Anticlockwise on the sheet, 0 to 359."
          deg={c.rotation_deg ?? 0}
          onCommit={(v) => set({ rotation_deg: ((v % 360) + 360) % 360 })}
        />
        <div className={styles.grid2}>
          <LengthField
            label="Centre across"
            mm={c.x_mm}
            min={-1_000_000}
            onCommit={(v) => run({ type: 'move_column', id: c.id, x_mm: v, y_mm: c.y_mm })}
          />
          <LengthField
            label="Centre down"
            mm={c.y_mm}
            min={-1_000_000}
            onCommit={(v) => run({ type: 'move_column', id: c.id, x_mm: c.x_mm, y_mm: v })}
          />
        </div>
        <div className={styles.field}>
          <span>Where this size came from</span>
          <Provenance source={c.provenance.source} />
        </div>
        <button
          type="button"
          className={styles.btn}
          onClick={() => {
            run({ type: 'remove_column', id: c.id });
            onSelect(null);
          }}
        >
          Delete column
        </button>
        <h3 className={styles.h3}>Checks</h3>
        {findingList(c.id)}
      </div>
    );
  }

  if (selection?.kind === 'opening') {
    const o = plan.openings.find((x) => x.id === selection.id);
    if (!o) return <p className={styles.muted}>That opening is gone.</p>;
    const patch = (p: Partial<typeof o>) => run({ type: 'update_opening', id: o.id, patch: p });
    return (
      <div className={styles.panel}>
        <h2 className={styles.h2}>
          {o.kind === 'door' ? 'Door' : o.kind === 'window' ? 'Window' : 'Opening'}
        </h2>
        <label className={styles.field}>
          <span>Kind</span>
          <select
            className={styles.select}
            value={o.kind}
            onChange={(e) =>
              patch({
                kind: e.target.value as typeof o.kind,
                sill_mm: e.target.value === 'window' ? 900 : 0,
                swing: e.target.value === 'door' ? 'left' : 'none',
              })
            }
          >
            <option value="door">Door</option>
            <option value="window">Window</option>
            <option value="opening">Opening (no door)</option>
          </select>
        </label>
        <div className={styles.grid2}>
          <LengthField
            label="Width"
            mm={o.width_mm}
            min={300}
            onCommit={(v) => patch({ width_mm: v })}
          />
          <LengthField
            label="Height"
            mm={o.height_mm}
            min={300}
            onCommit={(v) => patch({ height_mm: v })}
          />
        </div>
        {o.kind === 'window' ? (
          <LengthField
            label="Sill height"
            mm={o.sill_mm}
            min={0}
            onCommit={(v) => patch({ sill_mm: v })}
          />
        ) : null}
        <LengthField
          label="Centre from wall start"
          mm={o.offset_mm}
          min={0}
          onCommit={(v) => patch({ offset_mm: v })}
        />
        {o.kind === 'door' ? (
          <>
            <label className={styles.field}>
              <span>Opens</span>
              <select
                className={styles.select}
                value={o.swing}
                onChange={(e) => patch({ swing: e.target.value as typeof o.swing })}
              >
                <option value="left">Hinged, hinge at the start</option>
                <option value="right">Hinged, hinge at the end</option>
                <option value="sliding">Sliding</option>
              </select>
            </label>
            <button
              type="button"
              className={styles.btn}
              onClick={() => patch({ side: o.side === 1 ? -1 : 1 })}
            >
              Open to the other side
            </button>
          </>
        ) : null}
        <Provenance source={o.provenance.source} />
        <button
          type="button"
          className={styles.btnGhost}
          onClick={() => {
            run({ type: 'remove_opening', id: o.id });
            onSelect(null);
          }}
        >
          Delete
        </button>
        <p className={styles.caption}>Drag it along its wall to move it.</p>
        <h3 className={styles.h3}>Checks</h3>
        {findingList(o.id)}
      </div>
    );
  }

  if (selection?.kind === 'annotation') {
    const n = plan.annotations.find((x) => x.id === selection.id);
    if (!n) return <p className={styles.muted}>That note is gone.</p>;
    const lock = layerState(plan, 'annotations');
    const patch = (p: Extract<PlanCommand, { type: 'update_annotation' }>['patch']) =>
      run({ type: 'update_annotation', id: n.id, patch: p });
    const targetName = n.target_id
      ? (plan.rooms.find((r) => r.id === n.target_id)?.name ??
        (plan.walls.some((w) => w.id === n.target_id) ? 'a wall' : 'a door or window'))
      : null;
    return (
      <div className={styles.panel}>
        <h2 className={styles.h2}>Note</h2>
        {lock.locked ? <p className={styles.caption}>{lockedMessage(lock.name)}</p> : null}
        <label className={styles.field}>
          <span>Text</span>
          <input
            className={styles.input}
            defaultValue={n.text}
            key={n.id + n.text}
            maxLength={NOTE_TEXT_MAX}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            onBlur={(e) =>
              e.target.value.trim() && e.target.value !== n.text && patch({ text: e.target.value })
            }
          />
          <span className={styles.caption}>{`Plain text, up to ${NOTE_TEXT_MAX} characters.`}</span>
        </label>
        <div className={styles.grid2}>
          <label className={styles.field}>
            <span>Size</span>
            <select
              className={styles.select}
              value={n.size}
              onChange={(e) => patch({ size: e.target.value as typeof n.size })}
            >
              <option value="small">Small</option>
              <option value="medium">Medium</option>
              <option value="large">Large</option>
            </select>
          </label>
          <label className={styles.field}>
            <span>Turn</span>
            <select
              className={styles.select}
              value={n.rotation_deg === 90 ? 90 : 0}
              onChange={(e) => patch({ rotation_deg: Number(e.target.value) })}
            >
              <option value={0}>Level</option>
              <option value={90}>Upright (90°)</option>
            </select>
          </label>
        </div>
        {targetName ? (
          <>
            <p className={styles.caption}>{`Attached to ${targetName}: it moves with it.`}</p>
            <button type="button" className={styles.btn} onClick={() => patch({ target_id: null })}>
              Detach
            </button>
          </>
        ) : (
          <p className={styles.caption}>
            A free note. To attach one, add it with the Note tool on a room or wall.
          </p>
        )}
        <p className={styles.caption}>Drag the note to move it; double-click to edit its text.</p>
        <button
          type="button"
          className={styles.btnGhost}
          onClick={() => {
            run({ type: 'remove_annotation', id: n.id });
            onSelect(null);
          }}
        >
          Delete
        </button>
      </div>
    );
  }

  if (selection?.kind === 'dimension') {
    const d = plan.dimensions.find((x) => x.id === selection.id);
    const g = d && dimensionGeom(plan, d);
    if (!d || !g) return <p className={styles.muted}>That dimension is gone.</p>;
    const lock = layerState(plan, 'dimensions');
    const ends = [g.attached.a, g.attached.b].filter(Boolean).length;
    return (
      <div className={styles.panel}>
        <h2 className={styles.h2}>Dimension</h2>
        <p className={styles.num}>{lenBoth(g.value_mm)}</p>
        <p className={styles.caption}>
          {ends === 2
            ? 'Both ends follow corners: when they move, this dimension follows and shows the new length.'
            : ends === 1
              ? 'One end is not attached to a corner (dashed): it stays where it is when the plan changes.'
              : 'Neither end is attached to a corner (dashed): it measures two fixed points.'}
        </p>
        <p className={styles.caption}>
          The number is worked out from the plan. Typing a size here never moves a wall: change the
          wall in its own panel.
        </p>
        {lock.locked ? <p className={styles.caption}>{lockedMessage(lock.name)}</p> : null}
        <LengthField
          label="Distance of the line from what it measures"
          mm={Math.abs(d.offset_mm)}
          min={0}
          onCommit={(v) =>
            run({
              type: 'update_dimension',
              id: d.id,
              patch: { offset_mm: Math.min(20_000, v) * (d.offset_mm < 0 ? -1 : 1) },
            })
          }
        />
        <div className={styles.row}>
          <button
            type="button"
            className={styles.btn}
            onClick={() =>
              run({ type: 'update_dimension', id: d.id, patch: { offset_mm: -d.offset_mm } })
            }
          >
            Other side
          </button>
          <button
            type="button"
            className={styles.btnGhost}
            onClick={() => {
              run({ type: 'remove_dimension', id: d.id });
              onSelect(null);
            }}
          >
            Delete
          </button>
        </div>
        <p className={styles.caption}>Drag the line to move it nearer or further.</p>
      </div>
    );
  }

  // Nothing selected: the plan.
  return (
    <div className={styles.panel}>
      <h2 className={styles.h2}>Plan</h2>
      <div className={styles.grid2}>
        <LengthField
          label="Plot width"
          mm={plan.plot?.width.value_mm ?? 0}
          min={1_000}
          onCommit={(v) =>
            run({
              type: 'set_plot',
              width_mm: v,
              depth_mm: plan.plot?.depth.value_mm ?? v,
              source: 'user',
            })
          }
        />
        <LengthField
          label="Plot depth"
          mm={plan.plot?.depth.value_mm ?? 0}
          min={1_000}
          onCommit={(v) =>
            run({
              type: 'set_plot',
              width_mm: plan.plot?.width.value_mm ?? v,
              depth_mm: v,
              source: 'user',
            })
          }
        />
      </div>
      {plan.plot ? (
        <Provenance source={plan.plot.width.provenance.source} />
      ) : (
        <p className={styles.caption}>No plot set. Type a width and depth to show it.</p>
      )}
      <label className={styles.field}>
        <span>The entrance side (top of the plan) faces</span>
        <select
          className={styles.select}
          value={plan.facing ?? ''}
          onChange={(e) =>
            run({ type: 'set_facing', facing: (e.target.value || null) as Facing | null })
          }
        >
          <option value="">I do not know</option>
          <option value="north">North</option>
          <option value="east">East</option>
          <option value="south">South</option>
          <option value="west">West</option>
        </select>
      </label>
      <p className={styles.caption}>Tatva never guesses which way a home faces.</p>
      <SitePanel plan={plan} units={units} run={run} showSite={showSite} onShowSite={onShowSite} />
      <WetAreasToggle on={wetOverlay} onChange={onWetOverlay} />
      <LengthField
        label="Wall height"
        mm={plan.wall_height.value_mm}
        min={2_000}
        onCommit={(v) => run({ type: 'set_wall_height', value_mm: v, source: 'user' })}
      />
      <h3 className={styles.h3}>Style (3D)</h3>
      <p className={styles.caption}>Finishes change the look only; no size moves.</p>
      <label className={styles.field}>
        <span>Floors</span>
        <select
          className={styles.select}
          value={plan.style.floor}
          onChange={(e) => run({ type: 'set_style', floor: e.target.value })}
        >
          {simpleFinishes('floor', finishes).map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </label>
      <label className={styles.field}>
        <span>Walls</span>
        <select
          className={styles.select}
          value={plan.style.wall}
          onChange={(e) => run({ type: 'set_style', wall: e.target.value })}
        >
          {simpleFinishes('wall', finishes).map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </label>
      <p className={styles.caption}>Material colours are demo swatches, not products or prices.</p>
      {underlay ? (
        <>
          <h3 className={styles.h3}>Uploaded plan</h3>
          <p
            className={styles.caption}
          >{`${underlay.file_name}. ${underlay.calibrated ? 'Scaled from a length you typed.' : 'Not scaled yet: use Calibrate.'}`}</p>
          <label className={styles.field}>
            <span>Image strength</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={underlay.opacity}
              onChange={(e) =>
                run({
                  type: 'set_underlay',
                  underlay: { ...underlay, opacity: Number(e.target.value) },
                })
              }
            />
          </label>
        </>
      ) : null}
      <h3 className={styles.h3}>Room sizes</h3>
      <label className={styles.row}>
        <input
          type="checkbox"
          checked={roomSizes.all}
          onChange={(e) => onRoomSizes({ all: e.target.checked, rooms: {} })}
        />
        <span>Show the width and depth of every room</span>
      </label>
      <p className={styles.caption}>
        Inside sizes between wall faces; rooms that are not rectangles show their overall sizes.
        Drawn from the walls, so they always match. Kept on this device, not in the plan.
      </p>
      <h3 className={styles.h3}>Editing</h3>
      <label className={styles.row}>
        <input type="checkbox" checked={snapBack} onChange={(e) => onSnapBack(e.target.checked)} />
        <span>Undo moves that cut off a room</span>
      </label>
      <p className={styles.caption}>
        When on, a drag that leaves a room with no door route to the entrance is undone, with the
        reason. Kept on this device, not in the plan.
      </p>
      <h3 className={styles.h3}>Totals</h3>
      <p
        className={styles.muted}
      >{`${plan.walls.length} walls, ${plan.rooms.length} rooms, ${plan.openings.length} doors and windows.`}</p>
    </div>
  );
}

/** The wall's angle (D-DS-105): degrees anticlockwise on screen from the sheet's left-to-right
 * line, measured from the wall's first corner. Enter or leaving the field turns the wall about
 * that corner, keeping its length. */
/** The wall type select (DS-014, D-DS-111) with a one-line note on what happened to the thickness. */
function WallTypeField({
  kind,
  thickness,
  onChange,
}: {
  kind: WallKind;
  thickness: number;
  onChange: (kind: WallKind) => void;
}) {
  const [note, setNote] = useState<string | null>(null);
  return (
    <label className={styles.field}>
      <span>Type</span>
      <select
        className={styles.select}
        value={kind}
        onChange={(e) => {
          const next = e.target.value as WallKind;
          const t = wallTypeThickness({ kind, thickness_mm: thickness }, next);
          const label = WALL_TYPES[next].label;
          setNote(
            t !== thickness
              ? `Thickness set to the ${label} default, ${t.toLocaleString('en-IN')} mm.`
              : t !== WALL_TYPES[next].default_mm
                ? `Your thickness of ${t.toLocaleString('en-IN')} mm is kept (the ${label} default is ${WALL_TYPES[next].default_mm.toLocaleString('en-IN')} mm).`
                : null,
          );
          onChange(next);
        }}
      >
        {WALL_TYPE_ORDER.map((k) => (
          <option key={k} value={k}>
            {WALL_TYPES[k].label}
          </option>
        ))}
      </select>
      {note ? (
        <span className={styles.caption} role="status">
          {note}
        </span>
      ) : null}
    </label>
  );
}

function AngleField({
  deg,
  onCommit,
  label = 'Angle in degrees (turns the wall about its first corner)',
  help = '0 points right across the sheet, 90 points up the sheet; angles go anticlockwise. The length and where it came from stay the same.',
}: {
  deg: number;
  onCommit: (v: number) => void;
  label?: string;
  help?: string;
}) {
  const shown = Math.round(deg * 10) / 10;
  const [text, setText] = useState(String(shown));
  const [bad, setBad] = useState(false);
  const [prev, setPrev] = useState(shown);
  if (prev !== shown) {
    setPrev(shown);
    setText(String(shown));
  }
  const commit = () => {
    const v = parseAngle(text);
    if (v === null) {
      setBad(true);
      return;
    }
    setBad(false);
    if (Math.abs(v - shown) > 0.05) onCommit(v);
  };
  return (
    <label className={styles.field}>
      <span>{label}</span>
      <input
        className={`${styles.input} ${bad ? styles.inputError : ''}`}
        value={text}
        inputMode="decimal"
        aria-invalid={bad}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
      <span className={styles.caption}>{help}</span>
      {bad ? <span className={styles.error}>Type an angle in degrees, such as 30.</span> : null}
    </label>
  );
}

/** DS-013: every side of a closed room with a stretch control (`move_room_edge`), and "Grow or
 * shrink all sides" (`offset_room`). Replaces PS-1's rectangle-only stretch. */
function RoomSides({
  analysis,
  roomId,
  units,
  run,
}: {
  analysis: PlanAnalysis;
  roomId: string;
  units: Units;
  run: (c: PlanCommand) => void;
}) {
  const [text, setText] = useState(units === 'metric' ? '300' : '1 ft');
  const [bad, setBad] = useState(false);
  const sides = roomSides(analysis, roomId);
  const amount = (): number | null => {
    const v = parseTypedLength(text, units);
    if (!v) {
      setBad(true);
      return null;
    }
    setBad(false);
    return v;
  };
  const edge = (wallId: string, sign: 1 | -1) => {
    const v = amount();
    if (v) run({ type: 'move_room_edge', id: roomId, wall_id: wallId, delta_mm: sign * v });
  };
  const all = (sign: 1 | -1) => {
    const v = amount();
    if (v) run({ type: 'offset_room', id: roomId, delta_mm: sign * v });
  };
  if (!sides.length) {
    return (
      <div className={styles.field}>
        <span>Sides</span>
        <button
          type="button"
          className={styles.btn}
          disabled
          aria-describedby={`${roomId}-sides-why`}
        >
          Stretch a side
        </button>
        <span id={`${roomId}-sides-why`} className={styles.caption}>
          Close this room with walls first.
        </span>
      </div>
    );
  }
  return (
    <div className={styles.field}>
      <span>Sides (neighbours on a side give or take)</span>
      <label className={styles.row}>
        <span className={styles.caption}>By how much</span>
        <input
          className={`${styles.input} ${bad ? styles.inputError : ''}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="By how much"
          aria-invalid={bad}
          size={6}
        />
      </label>
      {bad ? <span className={styles.error}>Type a length such as 300, 0.3 m or 1 ft.</span> : null}
      <ul className={styles.sideList} aria-label="Sides">
        {sides.map((s) => (
          <li key={s.index} className={styles.sideRow}>
            <span>{`Side ${s.index}, facing ${s.facing}`}</span>
            <span className={styles.num}>{len(s.length_mm, units)}</span>
            <button
              type="button"
              className={styles.btn}
              onClick={() => edge(s.wall_id, 1)}
              aria-label={`Grow side ${s.index} (${s.facing})`}
              title="Move this side out"
            >
              +
            </button>
            <button
              type="button"
              className={styles.btn}
              onClick={() => edge(s.wall_id, -1)}
              aria-label={`Shrink side ${s.index} (${s.facing})`}
              title="Move this side in"
            >
              −
            </button>
          </li>
        ))}
      </ul>
      <div className={styles.row}>
        <span className={styles.caption}>Grow or shrink all sides</span>
        <button
          type="button"
          className={styles.btn}
          onClick={() => all(1)}
          aria-label="Grow all sides"
        >
          +
        </button>
        <button
          type="button"
          className={styles.btn}
          onClick={() => all(-1)}
          aria-label="Shrink all sides"
        >
          −
        </button>
      </div>
    </div>
  );
}

/** Rotate and duplicate buttons for a selection (every drag has a button or key, WCAG 2.2 SC
 * 2.5.7). Turning a selection by any angle is not built yet (one wall's angle is, DS-013). */
function SelectionActions({
  onRotate,
  onDuplicate,
}: {
  onRotate: (quarterTurns: number) => void;
  onDuplicate: () => void;
}) {
  const [why, setWhy] = useState(false);
  return (
    <>
      <div className={styles.row}>
        <button
          type="button"
          className={styles.btn}
          onClick={() => onRotate(-1)}
          title="Rotate left ([)"
        >
          Rotate left
        </button>
        <button
          type="button"
          className={styles.btn}
          onClick={() => onRotate(1)}
          title="Rotate right (])"
        >
          Rotate right
        </button>
        <button
          type="button"
          className={styles.btn}
          onClick={onDuplicate}
          title="Duplicate (Ctrl or Cmd + D)"
        >
          Duplicate
        </button>
        <button
          type="button"
          className={`${styles.btn} ${styles.unavailable}`}
          aria-disabled="true"
          aria-expanded={why}
          onClick={() => setWhy((x) => !x)}
        >
          Any angle
        </button>
      </div>
      {why ? (
        <p className={styles.caption}>
          Turning a selection by any angle is not built yet; quarter turns work now. To set the
          angle of one wall, select the wall and type the angle.
        </p>
      ) : null}
    </>
  );
}

/** Two or more items: a summary, group actions, and (walls only) a common thickness and kind. */
function MultiPanel({
  plan,
  set,
  findings,
  units,
  run,
  onRotate,
  onDuplicate,
  onDelete,
}: {
  plan: PlanScene;
  set: SelectionSet;
  findings: PlanFinding[];
  units: Units;
  run: (c: PlanCommand | PlanCommand[]) => void;
  onRotate: (quarterTurns: number) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const ids = new Set(set.items.map((x) => x.id));
  const walls = set.items.every((x) => x.kind === 'wall')
    ? plan.walls.filter((w) => ids.has(w.id))
    : [];
  const thickness = new Set(walls.map((w) => w.thickness_mm));
  const kinds = new Set(walls.map((w) => w.kind));
  const mine = findings.filter((f) => f.element_ids.some((id) => ids.has(id)));
  return (
    <div className={styles.panel}>
      <h2 className={styles.h2}>{`${set.items.length} selected`}</h2>
      <p className={styles.muted}>{selectionSummary(plan, set)}</p>
      <SelectionActions onRotate={onRotate} onDuplicate={onDuplicate} />
      <button type="button" className={styles.btn} onClick={onDelete} title="Delete (Delete key)">
        Delete all
      </button>
      <p className={styles.caption}>
        Drag any selected item to move them all, or use the arrow keys (Shift for ten steps). One
        undo puts everything back.
      </p>
      {walls.length ? (
        <>
          <h3 className={styles.h3}>Walls</h3>
          <LengthField
            label={thickness.size === 1 ? 'Thickness' : 'Thickness (they differ; this sets all)'}
            mm={walls[0]!.thickness_mm}
            min={50}
            onCommit={(v) =>
              run(walls.map((w): PlanCommand => ({ type: 'set_wall', id: w.id, thickness_mm: v })))
            }
          />
          <label className={styles.field}>
            <span>Type</span>
            <select
              className={styles.select}
              value={kinds.size === 1 ? walls[0]!.kind : ''}
              onChange={(e) =>
                e.target.value &&
                run(
                  walls.map((w): PlanCommand => ({
                    type: 'set_wall',
                    id: w.id,
                    kind: e.target.value as WallKind,
                  })),
                )
              }
            >
              {kinds.size === 1 ? null : (
                <option value="" disabled>
                  Mixed
                </option>
              )}
              {WALL_TYPE_ORDER.map((k) => (
                <option key={k} value={k}>
                  {WALL_TYPES[k].label}
                </option>
              ))}
            </select>
          </label>
          <p className={styles.caption}>{`Total length ${len(
            walls.reduce((sum, w) => {
              const a = plan.nodes.find((n) => n.id === w.a);
              const b = plan.nodes.find((n) => n.id === w.b);
              return sum + (a && b ? Math.hypot(b.x_mm - a.x_mm, b.y_mm - a.y_mm) : 0);
            }, 0),
            units,
          )}`}</p>
        </>
      ) : null}
      <h3 className={styles.h3}>Checks</h3>
      {mine.length ? (
        <ul className={styles.list}>
          {mine.map((f, i) => (
            <li
              key={i}
              className={`${styles.finding} ${f.severity === 'error' ? styles.sevError : f.severity === 'warning' ? styles.sevWarning : styles.sevInfo}`}
            >
              {f.message}
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.caption}>No findings here.</p>
      )}
    </div>
  );
}

/** DS-051: the room's size guide: the minimum with its source and basis, and the target (a
 * Tatva guide when it is an assumption). */
function SizeGuide({
  plan,
  type,
  units,
}: {
  plan: PlanScene;
  type: PlanScene['rooms'][number]['type'];
  units: Units;
}) {
  const g = roomSizeGuide(type, planCityId(plan), plan.brief?.home ?? null, typologyTargetMm2);
  if (!g) return null;
  return (
    <p className={styles.caption} aria-label="Size guide">
      <strong>Size guide: </strong>
      {`minimum ${area(g.min_area_mm2, units)}, at least ${len(g.min_width_mm, units)} wide `}
      <span className={styles.badge}>{g.min_badge}</span>
      {` (${g.min_source}); target ${area(g.target_area_mm2, units)} `}
      <span className={styles.badge}>{g.target_badge}</span>
    </p>
  );
}
