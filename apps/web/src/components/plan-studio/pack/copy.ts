import { PLAN_DXF_LAYERS } from '@tatva/design';

/**
 * BF-160: the words of the architect pack and the Simple "Get drawings" dialog (copy deck
 * `pack.*`). In Simple the file kinds are named in plain words ("Drawings", "CAD files for your
 * architect", "Project file"), never by their engine names (`06` section 6). No rupee figure,
 * rate or total appears anywhere (SD-12).
 */
export const PACK_COPY = {
  'pack.dialog_title': 'Get drawings',
  'pack.button': 'Download the pack for my architect',
  'pack.help': 'One file with your plan summary, drawings, CAD files and the project file.',
  'pack.include_sheets': 'Include drawing sheets',
  'pack.include_sheets_help': 'Made on Tatva from your last saved version. This can take a minute.',
  'pack.print': 'Print drawing sheets',
  'pack.print_help':
    'Opens the print window for the floor on screen. Choose "Save as PDF" as the printer.',
  'pack.print_opened': 'Print window opened. Choose "Save as PDF" as the printer.',
  'pack.print_blocked':
    'The browser blocked the print window. Allow pop-ups for this page and try again.',
  'pack.more': 'More file types',
  'pack.more_help': 'Pictures, a 3D picture, a list of quantities and each file on its own.',
  'pack.empty_plan': 'Draw or choose a design first. There is nothing to put in the pack yet.',
  'progress.summary': 'Making your summary',
  'progress.drawings': 'Adding drawings for {floor}',
  'progress.cad': 'Adding CAD files',
  'progress.sheets': 'Waiting for drawing sheets',
  'progress.packing': 'Packing the file',
  'pack.success': 'Pack downloaded. Send this file to your architect.',
  'pack.error': 'The pack could not be made. Try again, or use More file types.',
  'pack.sheets_missing': 'Drawing sheets were not added. Use Print drawing sheets.',
  'pack.cad_failed': 'The CAD file for {floor} could not be made.',
} as const;

/** The summary PDF's words, in section order (BF-160 item 5). */
export const SUMMARY_COPY = {
  kicker: 'Home plan summary',
  made_with: 'Made with Tatva Plan Studio',
  asked: 'What you asked for',
  asked_none: 'Not recorded',
  design: 'The design chosen',
  design_from_options: 'Chosen from the designs Tatva showed.',
  design_own: 'The plan as it is now.',
  rooms: 'Rooms',
  rooms_none: 'No rooms yet.',
  room_guess: "Tatva's guess, please check",
  room_open: 'Size not known yet: the room is not closed by walls',
  checks: 'Checks',
  checks_empty: 'Nothing was checked: the plan has no walls or rooms yet.',
  vastu: 'Vastu',
  vastu_not_asked: 'Vastu was not asked for.',
  vastu_error: 'Not evaluated: the Vastu check could not run.',
  north_unknown: 'North: Not known yet',
  architect: 'For your architect',
  architect_line:
    'Sizes are as drawn in Tatva. They have not been measured on site unless marked. Please check every size before building.',
  concept:
    'Concept drawings: not for construction until professionally reviewed and site verified.',
  not_known: 'Not known yet',
  page: 'Page {n} of {total}',
} as const;

/** "Millimetres. Layers WALLS, ... and STAIRS." (the same caption as the export dialog's). */
export const CAD_LAYER_CAPTION = `Millimetres. Layers ${PLAN_DXF_LAYERS.slice(0, -1).join(', ')} and ${PLAN_DXF_LAYERS[PLAN_DXF_LAYERS.length - 1]}. Opens in AutoCAD and most CAD tools.`;

export function fillCopy(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);
}
