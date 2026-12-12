import { FURNITURE_PARAMETER_INFO, type PlanFurniture, type PlanScene } from '@tatva/contracts';
import {
  applyPlanCommands,
  furnitureKind,
  genericFurniture,
  genericSizeLine,
  isFixedSize,
  type PartParamField,
  type PlanCommand,
  PlanCommandError,
} from '@tatva/design';
import { len, type Units } from '../format';
import { FURNITURE_COPY } from '../furniture-copy';

/**
 * AHS-P05.4: the 3D inspector's words and its pure rules. Every word a person reads is here; a
 * param key never reaches the screen (`paramLabel`), and Tatva's own AI is "Tatva AI".
 */
export const INSPECTOR_COPY = {
  none: 'Select a piece in the view or the scene list to change its size, position and turn.',
  noneViewOnly: 'Select a piece in the view or the scene list to read its size, position and turn.',
  elsewhere: 'Rooms, walls, doors and windows change on the 2D plan.',
  elsewhereRoom: "A room's shape, walls, doors and windows change on the 2D plan.",
  elsewhereAction: 'Change on the 2D plan',
  elsewhereViewOnly: 'The size, turn and material of a piece show here when you select one.',
  piece: 'Piece',
  part: 'Part',
  size: 'Size',
  width: 'Width',
  depth: 'Depth',
  height: 'Height',
  turn: 'Turn',
  turnTo: (deg: number) => `${deg} degrees`,
  position: 'Position',
  x: 'X (from the left)',
  y: 'Y (from the top)',
  parameters: 'Parameters',
  modifiers: 'Modifiers',
  modifiersHint: 'Round edges, arrays, cut-outs and mirrors change in the Operations tab below.',
  lock: FURNITURE_COPY.lock,
  locked: 'Locked',
  lockedHint: FURNITURE_COPY.locked,
  source: 'Source',
  remove: FURNITURE_COPY.remove,
  catalogueSize: 'Catalogue size',
  measuredSize: 'Measured on site',
  checks: 'Checks',
  noChecks: 'No findings here.',
  auto: 'Worked out',
  mixed: 'Mixed',
  multiHint: 'Typing a size here sets it on every selected piece, as one change.',
  apply: 'Press Enter or leave the field to apply. One undo takes it back.',
  unreadable: (label: string, units: Units) =>
    units === 'metric'
      ? `${label}: type a length such as 1800 or 1.8 m.`
      : `${label}: type a length such as 6 ft or 72 in.`,
  notWhole: (label: string) => `${label}: type a whole number.`,
  range: (label: string, words: string) => `${label} must be ${words}.`,
  refused: 'That change could not be made.',
  readOnly: 'View only: these values are for reading.',
} as const;

const SIDE_LABEL = { width: 'Width', depth: 'Depth', height: 'Height' } as const;

/** A param key in words: the family's own sides first, then the furniture parameter labels. */
export function paramLabel(field: Pick<PartParamField, 'key' | 'side'>): string {
  if (field.side) return SIDE_LABEL[field.side];
  const info = (FURNITURE_PARAMETER_INFO as Record<string, { label: string } | undefined>)[
    field.key
  ];
  if (info) return info.label;
  const words = field.key.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "100 to 6,000 mm" or "4 in to 19 ft 8 in", in the person's units. */
export function rangeWords(min: number, max: number, units: Units, unit: 'mm' | 'count'): string {
  if (unit === 'count') return `${min} to ${max}`;
  if (units === 'metric') return `${Math.round(min).toLocaleString('en-IN')} to ${len(max, units)}`;
  return `${len(min, units)} to ${len(max, units)}`;
}

/** Where the piece's size comes from, in the furniture panel's own words. */
export function sourceWords(f: PlanFurniture): string {
  if (f.size.source === 'catalogue_listed') return INSPECTOR_COPY.catalogueSize;
  if (f.size.source === 'site_verified') return INSPECTOR_COPY.measuredSize;
  const item = f.item.kind === 'generic' ? genericFurniture(f.item.ref) : undefined;
  if (item && f.size.source === 'generic_standard') return genericSizeLine(item);
  if (furnitureKind(f) === 'verified') return FURNITURE_COPY.confirmed;
  return f.size.note ?? FURNITURE_COPY.estimate;
}

/** A catalogue or site-measured size is a fact: shown, never edited (MVP-T20). */
export const fixedSize = (f: PlanFurniture): boolean => isFixedSize(f);

/** Snake-case keys in an engine message become words, so no raw param name reaches the screen. */
export function plainMessage(message: string, fields: readonly PartParamField[]): string {
  let out = message;
  for (const f of fields)
    out = out.replace(new RegExp(`\\b${f.key}\\b`, 'g'), paramLabel(f).toLowerCase());
  out = out.replace(/\b([a-z]+_[a-z_]+)\b/g, (k) => k.replace(/_/g, ' '));
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/**
 * Runs the commands on a copy of the plan first, so the engine's own checks (ranges, the room,
 * locks, the family's cross checks) refuse a change before it is sent. Null when it would apply;
 * the reason otherwise. Nothing is changed here.
 */
export function refusalOf(
  plan: PlanScene,
  cmds: readonly PlanCommand[],
  fields: readonly PartParamField[] = [],
): string | null {
  try {
    applyPlanCommands(plan, cmds);
    return null;
  } catch (e) {
    return e instanceof PlanCommandError ? plainMessage(e.message, fields) : INSPECTOR_COPY.refused;
  }
}

/** Every quarter turn a piece can take. */
export const QUARTER_TURNS = [0, 90, 180, 270] as const;
