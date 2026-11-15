'use client';

import type { PlanScene, PlanWall } from '@tatva/contracts';
import {
  hitLayers,
  interiorPoint,
  isLayerVisible,
  levelUnderlay,
  type PlanAnalysis,
  pointAt,
  columnPolygon,
  wallBands,
  WALL_TYPES,
} from '@tatva/design';
import { memo, type ReactNode, useEffect, useMemo } from 'react';
import { elementDomId, openingLabel, roomLabel, wallLabel, wallSidesMap } from '../a11y/names';
import { area, len, type Units } from '../format';
import { roomSize, type SimpleUnits } from '../units-display';
import styles from '../studio.module.css';
import { crowdedSizeIds } from './label-crowding';

/**
 * The static layer of the plan canvas (DS-027, D-DS-031): what only changes when the plan, the
 * selection, the units or the zoom changes. Hover, drafts and snapping live in the active layer,
 * so moving the pointer never re-renders these elements.
 */

export interface View {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Commits of the static layer, for the development render check (DS-027 acceptance). */
export const canvasRenderCounts = { shapes: 0, labels: 0 };

/** Paper and grid: one rectangle per grid level drawn with a pattern (D-DS-032). */
export const Backdrop = memo(function Backdrop({
  view,
  gridMm,
  sw,
  id,
}: {
  view: View;
  gridMm: number;
  sw: number;
  id: string;
}) {
  // The same steps as before: a 10 times coarser grid once more than 160 lines would show.
  const minor = view.w / gridMm > 160 ? gridMm * 10 : gridMm;
  const major = minor * 10;
  const box = { x: view.x, y: view.y, width: view.w, height: view.h };
  return (
    <g aria-hidden="true">
      <rect className={styles.paper} {...box} />
      <defs>
        <pattern id={`${id}-minor`} patternUnits="userSpaceOnUse" width={minor} height={minor}>
          <path
            className={styles.gridPatternMinor}
            d={`M0 0H${minor}V${minor}H0Z`}
            strokeWidth={sw}
          />
        </pattern>
        <pattern id={`${id}-major`} patternUnits="userSpaceOnUse" width={major} height={major}>
          <path
            className={styles.gridPatternMajor}
            d={`M0 0H${major}V${major}H0Z`}
            strokeWidth={sw}
          />
        </pattern>
      </defs>
      <rect {...box} fill={`url(#${id}-minor)`} />
      <rect {...box} fill={`url(#${id}-major)`} />
    </g>
  );
});

export interface StaticLayerProps {
  plan: PlanScene;
  analysis: PlanAnalysis;
  units: Units;
  warnRooms: Set<string>;
  underlayUrl: string | null;
  selectedRooms: ReadonlySet<string>;
  selectedWalls: ReadonlySet<string>;
  selectedOpenings: ReadonlySet<string>;
  /** DS-014. */
  selectedColumns?: ReadonlySet<string>;
  fontMm: number;
  /** DS-015: the faint walls of the floor below, drawn over the room fills and under the walls. */
  ghost?: ReactNode;
  /** Prefix for element ids, so the canvas can point `aria-activedescendant` at them (DS-030). */
  idPrefix?: string;
  /**
   * BF-060 (D-BF-0604): the simple workspace labels each room with its size in the person's units
   * ("12 ft x 14 ft") instead of its area. Absent: the area, as before.
   */
  roomLabelSizes?: SimpleUnits;
  /** BF-062 (D-BF-0623): with `roomLabelSizes`, the size line hides where labels crowd. */
  crowdedSizes?: boolean;
}

const NO_IDS: ReadonlySet<string> = new Set();

/** DS-014: the drawing style of each wall type (glass is a thin double line). */
const WALL_TYPE_CLASS = {
  exterior: '',
  interior: '',
  partition: styles.wallPartition ?? '',
  glass: styles.wallGlass ?? '',
} as const;

/** Underlay, plot, rooms, walls and openings: independent of the view. */
const PlanShapes = memo(function PlanShapes({
  plan,
  analysis,
  units,
  warnRooms,
  underlayUrl,
  selectedRooms,
  selectedWalls,
  selectedOpenings,
  selectedColumns = NO_IDS,
  idPrefix = 'plan',
  ghost = null,
}: Omit<StaticLayerProps, 'fontMm'>) {
  useEffect(() => {
    canvasRenderCounts.shapes++;
  });
  // DS-006: the plan image lives on a level; the editor shows the lowest level.
  const underlay = levelUnderlay(plan);
  // DS-029: hidden layers are not drawn; locked ones are drawn without hit targets.
  const hit = hitLayers(plan);
  const show = {
    underlay: isLayerVisible(plan, 'underlay'),
    rooms: isLayerVisible(plan, 'rooms'),
    walls: isLayerVisible(plan, 'walls'),
    openings: isLayerVisible(plan, 'openings'),
  };
  const bands = useMemo(() => wallBands(plan, analysis), [plan, analysis]);
  // One look-up table instead of a search per wall (was quadratic in the wall count).
  const wallById = useMemo(() => new Map(plan.walls.map((w) => [w.id, w])), [plan.walls]);
  // DS-030: the rooms either side of each wall, for the walls' accessible names.
  const sides = useMemo(() => wallSidesMap(analysis), [analysis]);
  return (
    <>
      {underlayUrl && underlay && show.underlay ? (
        <image
          className={styles.underlay}
          href={underlayUrl}
          x={0}
          y={0}
          width={underlay.width_px * underlay.mm_per_px}
          height={underlay.height_px * underlay.mm_per_px}
          opacity={underlay.opacity}
          preserveAspectRatio="none"
        />
      ) : null}
      {plan.plot && !plan.site ? (
        <rect
          className={styles.plot}
          x={0}
          y={0}
          width={plan.plot.width.value_mm}
          height={plan.plot.depth.value_mm}
        />
      ) : null}
      {analysis.rooms.map((r) =>
        r.polygon && show.rooms ? (
          <polygon
            key={r.room.id}
            id={elementDomId(idPrefix, 'room', r.room.id)}
            role="graphics-symbol"
            aria-label={roomLabel(analysis, r, units)}
            {...(hit.rooms ? { 'data-kind': 'room', 'data-id': r.room.id } : {})}
            className={`${styles.room} ${selectedRooms.has(r.room.id) ? styles.roomSelected : warnRooms.has(r.room.id) ? styles.roomWarn : ''} ${hit.rooms ? '' : styles.noHit}`}
            points={r.polygon.map((p) => `${p.x},${p.y}`).join(' ')}
          />
        ) : null,
      )}
      {ghost}
      {(show.walls ? bands : []).map((b) => {
        const w = wallById.get(b.wall_id) as PlanWall;
        const cls = selectedWalls.has(w.id)
          ? styles.wallSelected
          : w.length.source === 'extracted'
            ? styles.wallExtracted
            : w.length.source === 'ai_estimate'
              ? styles.wallEstimated
              : styles.wall;
        // DS-030: the first piece carries the wall's name; the rest are hidden from screen readers.
        const label = wallLabel(plan, analysis, w.id, units, sides);
        return b.pieces.map((piece, i) => (
          <polygon
            key={`${w.id}-${i}`}
            {...(i === 0
              ? {
                  id: elementDomId(idPrefix, 'wall', w.id),
                  role: 'graphics-symbol',
                  'aria-label': label,
                }
              : { 'aria-hidden': true })}
            {...(hit.walls ? { 'data-kind': 'wall', 'data-id': w.id } : {})}
            className={`${styles.wall} ${WALL_TYPE_CLASS[w.kind]} ${cls} ${hit.walls ? '' : styles.noHit}`}
            points={piece.map((p) => `${p.x},${p.y}`).join(' ')}
          >
            <title>{`${WALL_TYPES[w.kind].label} wall ${len(analysis.walls.get(w.id)?.length_mm ?? 0, units)}`}</title>
          </polygon>
        ));
      })}
      {/* DS-014: columns, drawn with the wall fill so a column in a wall reads as one with it. */}
      {(show.walls ? plan.columns : []).map((c) => (
        <polygon
          key={c.id}
          id={elementDomId(idPrefix, 'column', c.id)}
          role="graphics-symbol"
          aria-label={`Column ${len(c.width_mm, units)} by ${len(c.depth_mm, units)}`}
          {...(hit.walls ? { 'data-kind': 'column', 'data-id': c.id } : {})}
          className={`${styles.wall} ${styles.column} ${selectedColumns.has(c.id) ? styles.wallSelected : ''} ${hit.walls ? '' : styles.noHit}`}
          points={columnPolygon(c)
            .map((p) => `${p.x},${p.y}`)
            .join(' ')}
        >
          <title>{`Column ${len(c.width_mm, units)} by ${len(c.depth_mm, units)}`}</title>
        </polygon>
      ))}
      {analysis.openings.map((o) => {
        if (!o.wall || !show.openings) return null;
        const g = o.wall;
        const a = pointAt(g, o.opening.offset_mm - o.opening.width_mm / 2);
        const c = pointAt(g, o.opening.offset_mm + o.opening.width_mm / 2);
        const sel = selectedOpenings.has(o.opening.id);
        const common = hit.openings
          ? ({ 'data-kind': 'opening', 'data-id': o.opening.id } as const)
          : {};
        let shape = null;
        if (o.opening.kind === 'window') {
          shape = (
            <line
              className={`${styles.windowLine} ${sel ? styles.openingSelected : ''}`}
              x1={a.x}
              y1={a.y}
              x2={c.x}
              y2={c.y}
              {...common}
            />
          );
        } else if (
          o.opening.kind === 'door' &&
          (o.opening.swing === 'left' || o.opening.swing === 'right')
        ) {
          const s = o.opening.side;
          const hinge = o.opening.swing === 'left' ? a : c;
          const free = o.opening.swing === 'left' ? c : a;
          const tip = {
            x: hinge.x - g.dir.y * s * o.opening.width_mm,
            y: hinge.y + g.dir.x * s * o.opening.width_mm,
          };
          const sweep = (o.opening.swing === 'left') === (s === 1) ? 1 : 0;
          shape = (
            <g {...common}>
              <line
                className={`${styles.doorLeaf} ${sel ? styles.openingSelected : ''}`}
                x1={hinge.x}
                y1={hinge.y}
                x2={tip.x}
                y2={tip.y}
                {...common}
              />
              <path
                className={styles.doorArc}
                d={`M ${tip.x} ${tip.y} A ${o.opening.width_mm} ${o.opening.width_mm} 0 0 ${sweep} ${free.x} ${free.y}`}
              />
            </g>
          );
        } else {
          shape = (
            <line
              className={`${styles.openingLine} ${sel ? styles.openingSelected : ''}`}
              x1={a.x}
              y1={a.y}
              x2={c.x}
              y2={c.y}
              {...common}
            />
          );
        }
        return (
          <g key={o.opening.id} className={hit.openings ? undefined : styles.noHit}>
            <g aria-hidden="true">{shape}</g>
            <line
              className={styles.openingHit}
              id={elementDomId(idPrefix, 'opening', o.opening.id)}
              role="graphics-symbol"
              aria-label={openingLabel(plan, analysis, o.opening.id, units)}
              x1={a.x}
              y1={a.y}
              x2={c.x}
              y2={c.y}
              {...common}
            >
              <title>{`${o.opening.kind} ${len(o.opening.width_mm, units)}`}</title>
            </line>
          </g>
        );
      })}
    </>
  );
});

/** Room names and areas; positions and widths are worked out once per analysis. */
const RoomLabels = memo(function RoomLabels({
  analysis,
  units,
  fontMm,
  show = true,
  sizes,
  crowded = false,
}: {
  analysis: PlanAnalysis;
  units: Units;
  fontMm: number;
  /** DS-029: false while the rooms layer is hidden. */
  show?: boolean;
  /** BF-060: room sizes (width by depth) in these units instead of the area. */
  sizes?: SimpleUnits;
  /** BF-062: hide the size line of crowded labels (with `sizes` only). */
  crowded?: boolean;
}) {
  useEffect(() => {
    canvasRenderCounts.labels++;
  });
  const spots = useMemo(
    () =>
      analysis.rooms.flatMap((r) => {
        if (!r.polygon) return [];
        const xs = r.polygon.map((q) => q.x);
        const ys = r.polygon.map((q) => q.y);
        return [
          {
            r,
            p: interiorPoint(r.polygon),
            roomW: Math.max(...xs) - Math.min(...xs),
            roomD: Math.max(...ys) - Math.min(...ys),
          },
        ];
      }),
    [analysis],
  );
  // Labels shrink to fit narrow rooms (about 0.55 of the font size per character).
  const fontOf = (name: string, roomW: number) =>
    Math.max(60, Math.min(fontMm, (roomW * 0.9) / Math.max(4, name.length * 0.55)));
  const hidden = useMemo(
    () =>
      crowded && sizes
        ? crowdedSizeIds(
            spots.map(({ r, p, roomW, roomD }) => ({
              id: r.room.id,
              x: p.x,
              y: p.y,
              roomW,
              roomD,
              name: r.room.name,
              size: roomSize(roomW, roomD, sizes),
              font: fontOf(r.room.name, roomW),
            })),
          )
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [crowded, sizes, spots, fontMm],
  );
  return (
    <>
      {(show ? spots : []).map(({ r, p, roomW, roomD }) => {
        const f = fontOf(r.room.name, roomW);
        const sizeHidden = hidden?.has(r.room.id) ?? false;
        return (
          <g key={`l-${r.room.id}`} aria-hidden="true">
            <text
              className={styles.label}
              x={p.x}
              y={p.y - f * 0.2}
              fontSize={f}
              textAnchor="middle"
            >
              {r.room.name}
            </text>
            {sizeHidden ? null : (
              <text
                className={styles.labelMuted}
                x={p.x}
                y={p.y + f}
                fontSize={f * 0.8}
                textAnchor="middle"
              >
                {sizes ? roomSize(roomW, roomD, sizes) : area(r.net_area_mm2, units)}
              </text>
            )}
          </g>
        );
      })}
    </>
  );
});

export function StaticLayer({ fontMm, roomLabelSizes, crowdedSizes, ...shapes }: StaticLayerProps) {
  return (
    <>
      <PlanShapes {...shapes} />
      <RoomLabels
        analysis={shapes.analysis}
        units={shapes.units}
        fontMm={fontMm}
        show={isLayerVisible(shapes.plan, 'rooms')}
        sizes={roomLabelSizes}
        crowded={crowdedSizes}
      />
    </>
  );
}
