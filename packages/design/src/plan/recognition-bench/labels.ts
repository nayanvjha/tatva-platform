/**
 * DS-022 recognition benchmark: the label format (D-DS-075). Dev only: it lives in
 * `packages/design`, not `packages/contracts`, so it uses no contracts version. The prompt asked
 * for a zod schema, but this package has no zod dependency and DS-022 may not add one, so the
 * schema is a hand-written, dependency-free validator (`parseRecognitionLabel`) with the same
 * strictness: unknown keys, wrong types and a licence without `commercial_use: true` are refused.
 *
 * Coordinates are image pixels, origin top left, x to the right, y down.
 */

export const RECOGNITION_LABEL_VERSION = 'recognition-label-1' as const;

export type LicenceKind = 'tatva_drawn' | 'founder_supplied' | 'licensed';

export interface LabelLicence {
  kind: LicenceKind;
  holder: string;
  licence_name: string;
  /** A URL, or a rights note for a drawn or founder-supplied image. */
  licence_url: string;
  /** ISO date the licence or rights note was read. */
  read_on: string;
  /** An image whose `commercial_use` is not `true` cannot be added. */
  commercial_use: true;
  notes: string;
}

export interface LabelImage {
  file: string;
  width: number;
  height: number;
  /** Lower-case hex SHA-256. */
  sha256: string;
  /**
   * `file_bytes`: the hash of the stored file. `grey_pixels`: the hash of the drawn image's grey
   * pixel bytes, row by row (Tatva-drawn images are drawn from their spec, not stored).
   */
  hash_of: 'file_bytes' | 'grey_pixels';
}

export interface LabelScale {
  /** Ground truth millimetres per pixel, or null when unknown. */
  mm_per_px: number | null;
  how: 'drawn' | 'printed_dimension' | 'unknown';
}

/** A wall centre line at any angle, with its drawn thickness. Same shape as `DetectedWall`. */
export interface LabelWall {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thickness_px: number;
}

export type LabelOpeningKind = 'door' | 'window' | 'opening';

export interface LabelOpening {
  kind: LabelOpeningKind;
  /** Index into `walls`. */
  wall_index: number;
  centre_px: [number, number];
  width_px: number;
  swing?: 'left' | 'right' | 'sliding' | 'none';
}

export interface LabelDimensionText {
  /** The printed string, exactly as drawn (for DS-024). */
  text: string;
  /** Axis-aligned box: x, y, width, height in pixels. */
  box: [number, number, number, number];
  value_mm: number;
}

export const RECOGNITION_TAGS = [
  'synthetic',
  'clean_cad',
  'scan',
  'photo',
  'hand_drawn',
  'diagonal',
  'rotated',
  'low_contrast',
  'blur',
  'noise',
  'outline_walls',
  'hatched',
  'dimension_text',
  'room_names',
  'indian_feet_inches',
] as const;
export type RecognitionTag = (typeof RECOGNITION_TAGS)[number];

export interface RecognitionLabel {
  version: typeof RECOGNITION_LABEL_VERSION;
  id: string;
  image: LabelImage;
  licence: LabelLicence;
  scale: LabelScale;
  walls: LabelWall[];
  openings: LabelOpening[];
  dimension_texts: LabelDimensionText[];
  tags: RecognitionTag[];
}

/** The licence row every Tatva-drawn synthetic image carries. */
export const TATVA_DRAWN_LICENCE: LabelLicence = {
  kind: 'tatva_drawn',
  holder: 'Tatva',
  licence_name: 'Tatva-owned synthetic drawing',
  licence_url:
    'rights note: drawn by Tatva code (packages/design/src/plan/recognition-bench), no third-party content',
  read_on: '2026-11-08',
  commercial_use: true,
  notes:
    'Generated from Tatva layouts (generatePlans output or hand-written in Tatva code) by a seeded drawing script. Not a member upload, not a web image, not from any dataset.',
};

export type ParseResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

type Obj = Record<string, unknown>;

class Checker {
  errors: string[] = [];
  obj(v: unknown, path: string, keys: readonly string[], optional: readonly string[] = []): Obj {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) {
      this.errors.push(`${path}: expected an object`);
      return {};
    }
    const o = v as Obj;
    for (const k of Object.keys(o))
      if (!keys.includes(k) && !optional.includes(k)) this.errors.push(`${path}.${k}: unknown key`);
    for (const k of keys) if (!(k in o)) this.errors.push(`${path}.${k}: missing`);
    return o;
  }
  str(v: unknown, path: string, min = 1): string {
    if (typeof v !== 'string' || v.length < min) this.errors.push(`${path}: expected a string`);
    return typeof v === 'string' ? v : '';
  }
  num(v: unknown, path: string, min = -Infinity, max = Infinity): number {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
      this.errors.push(`${path}: expected a number in [${min}, ${max}]`);
      return 0;
    }
    return v;
  }
  oneOf<T extends string>(v: unknown, path: string, values: readonly T[]): T {
    if (typeof v !== 'string' || !values.includes(v as T))
      this.errors.push(`${path}: expected one of ${values.join(', ')}`);
    return v as T;
  }
  arr(v: unknown, path: string, max = 10_000): unknown[] {
    if (!Array.isArray(v) || v.length > max) {
      this.errors.push(`${path}: expected an array of at most ${max}`);
      return [];
    }
    return v;
  }
}

const COORD = 100_000;

export function parseRecognitionLabel(input: unknown): ParseResult<RecognitionLabel> {
  const c = new Checker();
  const o = c.obj(input, 'label', [
    'version',
    'id',
    'image',
    'licence',
    'scale',
    'walls',
    'openings',
    'dimension_texts',
    'tags',
  ]);
  if (o.version !== RECOGNITION_LABEL_VERSION)
    c.errors.push(`label.version: expected ${RECOGNITION_LABEL_VERSION}`);
  const id = c.str(o.id, 'label.id');
  if (id && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) c.errors.push('label.id: bad characters');

  const im = c.obj(o.image, 'label.image', ['file', 'width', 'height', 'sha256', 'hash_of']);
  c.str(im.file, 'label.image.file');
  c.num(im.width, 'label.image.width', 1, 20_000);
  c.num(im.height, 'label.image.height', 1, 20_000);
  if (typeof im.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(im.sha256))
    c.errors.push('label.image.sha256: expected 64 lower-case hex characters');
  c.oneOf(im.hash_of, 'label.image.hash_of', ['file_bytes', 'grey_pixels'] as const);

  const li = c.obj(o.licence, 'label.licence', [
    'kind',
    'holder',
    'licence_name',
    'licence_url',
    'read_on',
    'commercial_use',
    'notes',
  ]);
  c.oneOf(li.kind, 'label.licence.kind', ['tatva_drawn', 'founder_supplied', 'licensed'] as const);
  c.str(li.holder, 'label.licence.holder');
  c.str(li.licence_name, 'label.licence.licence_name');
  c.str(li.licence_url, 'label.licence.licence_url');
  if (typeof li.read_on !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(li.read_on))
    c.errors.push('label.licence.read_on: expected an ISO date');
  if (li.commercial_use !== true)
    c.errors.push('label.licence.commercial_use: must be true; this image cannot be added');
  c.str(li.notes, 'label.licence.notes', 0);
  if (
    li.kind === 'licensed' &&
    typeof li.licence_url === 'string' &&
    !/^https:\/\//.test(li.licence_url)
  )
    c.errors.push('label.licence.licence_url: a licensed image needs the licence page URL');

  const sc = c.obj(o.scale, 'label.scale', ['mm_per_px', 'how']);
  if (sc.mm_per_px !== null) c.num(sc.mm_per_px, 'label.scale.mm_per_px', 0.01, 1_000);
  c.oneOf(sc.how, 'label.scale.how', ['drawn', 'printed_dimension', 'unknown'] as const);

  const walls = c.arr(o.walls, 'label.walls', 2_000);
  walls.forEach((w, i) => {
    const p = `label.walls[${i}]`;
    const wo = c.obj(w, p, ['x1', 'y1', 'x2', 'y2', 'thickness_px']);
    for (const k of ['x1', 'y1', 'x2', 'y2'] as const) c.num(wo[k], `${p}.${k}`, -COORD, COORD);
    c.num(wo.thickness_px, `${p}.thickness_px`, 0.5, 1_000);
  });

  const openings = c.arr(o.openings, 'label.openings', 2_000);
  openings.forEach((op, i) => {
    const p = `label.openings[${i}]`;
    const oo = c.obj(op, p, ['kind', 'wall_index', 'centre_px', 'width_px'], ['swing']);
    c.oneOf(oo.kind, `${p}.kind`, ['door', 'window', 'opening'] as const);
    const wi = c.num(oo.wall_index, `${p}.wall_index`, 0, walls.length - 1);
    if (!Number.isInteger(wi)) c.errors.push(`${p}.wall_index: expected an integer`);
    const cp = c.arr(oo.centre_px, `${p}.centre_px`, 2);
    if (cp.length !== 2) c.errors.push(`${p}.centre_px: expected [x, y]`);
    cp.forEach((v, k) => c.num(v, `${p}.centre_px[${k}]`, -COORD, COORD));
    c.num(oo.width_px, `${p}.width_px`, 0.5, COORD);
    if ('swing' in oo)
      c.oneOf(oo.swing, `${p}.swing`, ['left', 'right', 'sliding', 'none'] as const);
  });

  const dims = c.arr(o.dimension_texts, 'label.dimension_texts', 2_000);
  dims.forEach((d, i) => {
    const p = `label.dimension_texts[${i}]`;
    const dd = c.obj(d, p, ['text', 'box', 'value_mm']);
    c.str(dd.text, `${p}.text`);
    const box = c.arr(dd.box, `${p}.box`, 4);
    if (box.length !== 4) c.errors.push(`${p}.box: expected [x, y, w, h]`);
    box.forEach((v, k) => c.num(v, `${p}.box[${k}]`, -COORD, COORD));
    c.num(dd.value_mm, `${p}.value_mm`, 1, 1_000_000);
  });

  const tags = c.arr(o.tags, 'label.tags', RECOGNITION_TAGS.length);
  tags.forEach((t, i) => c.oneOf(t, `label.tags[${i}]`, RECOGNITION_TAGS));
  if (new Set(tags).size !== tags.length) c.errors.push('label.tags: duplicates');

  if (c.errors.length) return { ok: false, errors: c.errors };
  return { ok: true, value: input as RecognitionLabel };
}
