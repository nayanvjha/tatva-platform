/**
 * The Tatva DXF layer standard (DS-062, D-DS-210): the single source of layer names, colours and
 * line types for every DXF file Tatva writes, from the room designer (`../export-dxf.ts`) and from
 * Plan Studio (`../plan/dxf.ts`). A designer sees the same layer names whether a drawing came from
 * one room or a whole home.
 *
 * | Layer     | Colour (ACI) | Line type  | Meaning                                                         |
 * |-----------|--------------|------------|-----------------------------------------------------------------|
 * | WALLS     | 7 white      | CONTINUOUS | Walls: room inner faces (room) or solid wall pieces (plan)      |
 * | OPENINGS  | 4 cyan       | CONTINUOUS | Doors, windows and plain openings, with jambs or door leaves    |
 * | STRUCTURE | 8 grey       | CONTINUOUS | Columns, and beams overhead (drawn DASHED); drawn, never sized  |
 * | SERVICES  | 1 red        | CONTINUOUS | Service points such as switch boards and taps (room only)       |
 * | FURNITURE | 3 green      | CONTINUOUS | Furniture footprints or block inserts, with their names         |
 * | DIMS      | 2 yellow     | CONTINUOUS | Dimension lines with end ticks and millimetre text (" est.")    |
 * | NOTES     | 7 white      | CONTINUOUS | Units, engine and rules version, level, status and disclaimer   |
 * | ROOMS     | 8 grey       | CONTINUOUS | Room outlines with the room name and area text (plan only)      |
 * | STAIRS    | 6 magenta    | CONTINUOUS | Stairs with treads, walking line, arrow and UP or DN; floor     |
 * |           |              |            | openings (dashed with a cross)                                  |
 * | DIMENSIONS| 2 yellow     | CONTINUOUS | Running dimensions: every wall's length and the overall width   |
 * |           |              |            | and depth (plan only, written only when asked for, G-23)        |
 *
 * TB-10's seven layers keep their colours (D-TB-90); ROOMS keeps PS-1's colour 8 (D-PS-09);
 * STAIRS is new (colour 6, a drawing choice). PS-1's TEXT layer is retired: plan room labels go
 * on ROOMS and general notes on NOTES (D-DS-210). Every layer's own line type is CONTINUOUS; an
 * entity that must look different (a beam overhead, a stair arriving from below, a floor opening)
 * names DASHED itself.
 */

export interface DxfLayerDef {
  name: string;
  /** AutoCAD Colour Index. */
  color: number;
  linetype: 'CONTINUOUS';
  meaning: string;
}

export const DXF_LAYER_STANDARD = [
  {
    name: 'WALLS',
    color: 7,
    linetype: 'CONTINUOUS',
    meaning: 'Walls: room inner faces (room) or solid wall pieces (plan)',
  },
  {
    name: 'OPENINGS',
    color: 4,
    linetype: 'CONTINUOUS',
    meaning: 'Doors, windows and plain openings, with jambs or door leaves',
  },
  {
    name: 'STRUCTURE',
    color: 8,
    linetype: 'CONTINUOUS',
    meaning: 'Columns, and beams overhead (drawn DASHED); drawn, never sized',
  },
  {
    name: 'SERVICES',
    color: 1,
    linetype: 'CONTINUOUS',
    meaning: 'Service points such as switch boards and taps (room only)',
  },
  {
    name: 'FURNITURE',
    color: 3,
    linetype: 'CONTINUOUS',
    meaning: 'Furniture footprints or block inserts, with their names',
  },
  {
    name: 'DIMS',
    color: 2,
    linetype: 'CONTINUOUS',
    meaning: 'Dimension lines with end ticks and millimetre text (" est." for estimates)',
  },
  {
    name: 'NOTES',
    color: 7,
    linetype: 'CONTINUOUS',
    meaning: 'Units, engine and rules version, level, status and disclaimer',
  },
  {
    name: 'ROOMS',
    color: 8,
    linetype: 'CONTINUOUS',
    meaning: 'Room outlines with the room name and area text (plan only)',
  },
  {
    name: 'STAIRS',
    color: 6,
    linetype: 'CONTINUOUS',
    meaning: 'Stairs with treads, walking line, arrow and UP or DN; floor openings',
  },
  {
    name: 'DIMENSIONS',
    color: 2,
    linetype: 'CONTINUOUS',
    meaning:
      'Running dimensions along every wall and the overall width and depth (plan only, on request)',
  },
] as const satisfies readonly DxfLayerDef[];

export type DxfLayerName = (typeof DXF_LAYER_STANDARD)[number]['name'];

/** The standard layers with these names, in the standard's order. */
export function standardLayers(names: readonly DxfLayerName[]): DxfLayerDef[] {
  return DXF_LAYER_STANDARD.filter((l) => names.includes(l.name));
}

/** A line type for the LTYPE table: `pattern` is the R12 dash list (positive dash, negative gap). */
export interface DxfLinetypeDef {
  name: string;
  description: string;
  pattern: readonly number[];
}

/** The two line types every Tatva DXF file defines (TB-10's table, unchanged). */
export const DXF_LINETYPES: readonly DxfLinetypeDef[] = [
  { name: 'CONTINUOUS', description: 'Solid line', pattern: [] },
  { name: 'DASHED', description: 'Dashed, overhead', pattern: [100, -50] },
];
