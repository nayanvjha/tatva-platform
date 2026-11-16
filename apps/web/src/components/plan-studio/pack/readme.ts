import { CHECKS_SCREENING_LINE } from '@tatva/design';
import { CAD_LAYER_CAPTION, SUMMARY_COPY } from './copy';

/**
 * BF-160 item 4: `00-READ-ME-FIRST.txt`, what each file in the pack is, in plain words, with the
 * date, the floors (an empty floor says so), anything that could not be added, and the screening
 * line. Plain text with Windows line endings, so Notepad shows the lines too. Pure.
 */

export interface ReadmeFloor {
  name: string;
  /** False: the floor has no walls, so it has no drawing (its CAD file holds only notes). */
  hasWalls: boolean;
  /** False: its CAD file could not be made. */
  cad: boolean;
}

export interface ReadmeInput {
  planName: string;
  /** "16 November 2026". */
  date: string;
  /** The summary PDF's path in the pack. */
  summaryPath: string;
  projectPath: string;
  /** The server sheets' path, when they were added. */
  sheetsPath: string | null;
  floors: readonly ReadmeFloor[];
  /** Plain sentences about anything left out ("Drawing sheets were not added ..."). */
  notes: readonly string[];
  /** True when the PNG pictures were made (a browser that cannot make them leaves them out). */
  pictures: boolean;
}

export const README_NAME = '00-READ-ME-FIRST.txt';

/** The DXF error words (the export dialog's `DXF_ERROR`), for a floor whose CAD file failed. */
export const CAD_ERROR =
  'This plan could not be turned into DXF. Save it and try again, or download the plan file.';

export function packReadme(r: ReadmeInput): string {
  const lines = [
    'Home plan pack for your architect',
    r.planName,
    `Made with Tatva Plan Studio on ${r.date}.`,
    '',
    'What is in this pack',
    '',
    `${r.summaryPath}`,
    '  The plan summary. Open this first. It lists what you asked for, the design, every room',
    '  with its size, the checks with their sources, and Vastu.',
    '',
    'drawings/',
    r.pictures
      ? '  Drawings of each floor. The .svg files stay sharp at any size and open in a browser; the .png files are pictures.'
      : '  Drawings of each floor as .svg files. They stay sharp at any size and open in a browser.',
    '',
    'cad/',
    '  CAD files for your architect, one per floor (DXF).',
    `  ${CAD_LAYER_CAPTION}`,
    '',
    `${r.projectPath}`,
    '  The project file. The full plan with where every size came from. Tatva Plan Studio can',
    '  open it again.',
  ];
  if (r.sheetsPath)
    lines.push(
      '',
      r.sheetsPath,
      '  Drawing sheets made on Tatva from your saved plan: a title block, a scale and one plan',
      '  per floor.',
    );
  lines.push('', 'Floors', '');
  for (const f of r.floors) {
    const parts = [f.hasWalls ? 'drawing' : 'Empty floor (no walls yet, so no drawing)'];
    parts.push(f.cad ? 'CAD file' : `no CAD file: ${CAD_ERROR}`);
    lines.push(`- ${f.name}: ${parts.join('; ')}`);
  }
  if (r.notes.length) lines.push('', 'Please note', '', ...r.notes.map((n) => `- ${n}`));
  lines.push('', CHECKS_SCREENING_LINE, SUMMARY_COPY.architect_line, SUMMARY_COPY.concept, '');
  return lines.join('\r\n');
}
