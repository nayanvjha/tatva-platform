import type { SpatialFinding } from '@tatva/contracts';
import type {
  CirculationHeatmap,
  PlanAnalysis,
  RoomSunByHour,
  RoomVentilation,
} from '@tatva/design';
import { describe, expect, it } from 'vitest';
import {
  circulationDrawing,
  spatialFindingsDrawing,
  sunShadingDrawing,
  ventilationDrawing,
} from './spatial-overlay';

/**
 * SI-004: the findings overlay builder joins room-scoped findings to the active level's room
 * polygons, tints by severity colour, places a non-colour marker, dedupes to the worst finding per
 * room, and ignores plan-scoped findings and rooms not on this level.
 */

const square = (ox: number): { x: number; y: number }[] => [
  { x: ox, y: 0 },
  { x: ox + 100, y: 0 },
  { x: ox + 100, y: 100 },
  { x: ox, y: 100 },
];

// Minimal analysis: the builder reads only room.id, polygon and inner_polygon (via floorOutline).
const analysis = {
  rooms: [
    { room: { id: 'room-1' }, polygon: square(0), inner_polygon: square(0) },
    { room: { id: 'room-2' }, polygon: square(200), inner_polygon: square(200) },
  ],
} as unknown as PlanAnalysis;

function finding(over: Partial<SpatialFinding>): SpatialFinding {
  return {
    id: over.id ?? 'f',
    pillar: 'light_solar',
    severity: 'critical',
    colour: 'red',
    icon: 'alert',
    scope: 'room',
    roomId: null,
    roomName: null,
    levelId: null,
    statement: 's',
    method: 'estimated',
    confidence: 'medium',
    reason: 'r',
    needsProfessionalReview: false,
    priority: 1,
    ...over,
  };
}

describe('spatialFindingsDrawing (SI-004)', () => {
  it('tints each room-scoped finding by colour and sets a non-colour marker', () => {
    const out = spatialFindingsDrawing(analysis, [
      finding({ id: 'f1', roomId: 'room-1', colour: 'red', severity: 'critical' }),
      finding({ id: 'f2', roomId: 'room-2', colour: 'amber', severity: 'improvement' }),
    ]);
    expect(out?.rooms).toHaveLength(2);
    const r1 = out!.rooms.find((r) => r.id === 'room-1')!;
    expect(r1.colour).toBe('red');
    expect(r1.marker).toBe('!');
    expect(r1.poly.length).toBeGreaterThanOrEqual(3);
    expect(out!.rooms.find((r) => r.id === 'room-2')!.marker).toBe('→');
  });

  it('keeps the worst (first-ranked) finding when several target one room', () => {
    const out = spatialFindingsDrawing(analysis, [
      finding({ id: 'a', roomId: 'room-1', colour: 'red', severity: 'critical' }),
      finding({ id: 'b', roomId: 'room-1', colour: 'amber', severity: 'improvement' }),
    ]);
    expect(out?.rooms).toHaveLength(1);
    expect(out!.rooms[0]!.colour).toBe('red');
  });

  it('ignores plan-scoped findings and rooms not on this level, and marks focus', () => {
    const out = spatialFindingsDrawing(
      analysis,
      [
        finding({ id: 'plan', roomId: null }),
        finding({ id: 'gone', roomId: 'room-404' }),
        finding({ id: 'here', roomId: 'room-1' }),
      ],
      'room-1',
    );
    expect(out?.rooms).toHaveLength(1);
    expect(out!.rooms[0]!.id).toBe('room-1');
    expect(out!.rooms[0]!.focus).toBe(true);
  });

  it('returns null when nothing is drawable', () => {
    expect(spatialFindingsDrawing(analysis, [])).toBeNull();
    expect(spatialFindingsDrawing(analysis, [finding({ roomId: null })])).toBeNull();
  });
});

describe('simulation overlays (SI-007)', () => {
  it('sun shading lights rooms lit at the chosen hour', () => {
    const sun: RoomSunByHour[] = [
      {
        roomId: 'room-1',
        roomName: 'A',
        levelId: 'l',
        hours: [
          { localHour: 8, lit: false },
          { localHour: 12, lit: true },
        ],
      },
      {
        roomId: 'room-2',
        roomName: 'B',
        levelId: 'l',
        hours: [
          { localHour: 8, lit: true },
          { localHour: 12, lit: false },
        ],
      },
    ];
    const noon = sunShadingDrawing(analysis, sun, 1);
    expect(noon?.kind).toBe('sun');
    expect(noon!.rooms.find((r) => r.id === 'room-1')!.level).toBe(3);
    expect(noon!.rooms.find((r) => r.id === 'room-2')!.level).toBe(0);
  });

  it('circulation ramps traffic to four levels and marks dead ends', () => {
    const heatmap = {
      rooms: [
        {
          roomId: 'room-1',
          roomName: 'A',
          levelId: 'l',
          degree: 3,
          traffic: 90,
          deadEnd: false,
          unreachable: false,
          entry: true,
        },
        {
          roomId: 'room-2',
          roomName: 'B',
          levelId: 'l',
          degree: 1,
          traffic: 0,
          deadEnd: true,
          unreachable: false,
          entry: false,
        },
      ],
      entryRoomIds: ['room-1'],
      deadEndRoomIds: ['room-2'],
      unreachableRoomIds: [],
    } as CirculationHeatmap;
    const out = circulationDrawing(analysis, heatmap);
    expect(out?.kind).toBe('heatmap');
    expect(out!.rooms.find((r) => r.id === 'room-1')!.level).toBe(3);
    const r2 = out!.rooms.find((r) => r.id === 'room-2')!;
    expect(r2.level).toBe(0);
    expect(r2.label).toBe('dead end');
  });

  it('ventilation maps the cross-ventilation band to a level', () => {
    const vent: RoomVentilation[] = [
      {
        roomId: 'room-1',
        roomName: 'A',
        levelId: 'l',
        windowWalls: 2,
        maxSeparationDeg: 180,
        crossVentilation: 'good',
        score: 100,
        method: 'estimated',
      },
      {
        roomId: 'room-2',
        roomName: 'B',
        levelId: 'l',
        windowWalls: 0,
        maxSeparationDeg: 0,
        crossVentilation: 'none',
        score: 0,
        method: 'estimated',
      },
    ];
    const out = ventilationDrawing(analysis, vent);
    expect(out?.kind).toBe('ventilation');
    expect(out!.rooms.find((r) => r.id === 'room-1')!.level).toBe(3);
    expect(out!.rooms.find((r) => r.id === 'room-2')!.level).toBe(0);
  });
});
