import { describe, expect, it } from 'vitest';
import {
  BoardCanvas,
  BoardExport,
  BoardExportSetting,
  CopyBoard,
  ERROR_STATUS,
  LabelPlacement,
  Placement,
  PutBoardCanvas,
} from './index';

const item = {
  id: 'p_abc0123456',
  kind: 'item',
  item_id: '00000000-0000-4000-8000-000000000001',
  x: 10,
  y: 20,
  w: 300,
  h: 200,
  crop: { t: 0, r: 0.1, b: 0, l: 0.1 },
  keep_proportions: true,
  caption: true,
} as const;
const label = {
  id: 'p_label00001',
  kind: 'label',
  text: 'Living room, Sector 56',
  font: 'spectral',
  size: 'title',
  colour: 'ink',
  align: 'left',
  x: 40,
  y: 520,
  w: 400,
  h: 40,
  caption: false,
} as const;

describe('canvas contracts (A4)', () => {
  it('parses item and label placements and refuses bad ids, crops and fields', () => {
    expect(Placement.safeParse(item).success).toBe(true);
    expect(Placement.safeParse(label).success).toBe(true);
    expect(Placement.safeParse({ ...item, id: 'abc' }).success).toBe(false);
    expect(Placement.safeParse({ ...item, crop: { t: 0.95, r: 0, b: 0, l: 0 } }).success).toBe(
      false,
    );
    expect(Placement.safeParse({ ...item, w: 0 }).success).toBe(false);
    expect(Placement.safeParse({ ...item, x: Number.POSITIVE_INFINITY }).success).toBe(false);
    expect(Placement.safeParse({ ...item, z: 3 }).success).toBe(false);
    expect(Placement.safeParse({ ...label, text: 'x'.repeat(81) }).success).toBe(false);
    expect(Placement.safeParse({ ...label, text: '   ' }).success).toBe(false);
  });

  it('allows the eyebrow size only in IBM Plex Sans', () => {
    expect(LabelPlacement.safeParse({ ...label, size: 'eyebrow' }).success).toBe(false);
    expect(LabelPlacement.safeParse({ ...label, size: 'eyebrow', font: 'plex' }).success).toBe(
      true,
    );
  });

  it('parses a canvas and a save body, and caps the body', () => {
    expect(
      BoardCanvas.safeParse({
        board_id: '00000000-0000-4000-8000-000000000002',
        version: 0,
        orientation: 'landscape',
        background: 'ivory',
        placements: [],
        updated_at: null,
      }).success,
    ).toBe(true);
    const body = {
      base_version: 3,
      orientation: 'portrait',
      background: 'charcoal',
      placements: [item, label],
    };
    expect(PutBoardCanvas.safeParse(body).success).toBe(true);
    expect(PutBoardCanvas.safeParse({ ...body, background: 'pink' }).success).toBe(false);
    expect(
      PutBoardCanvas.safeParse({
        ...body,
        placements: Array.from({ length: 201 }, () => item),
      }).success,
    ).toBe(false);
    expect(CopyBoard.safeParse({}).success).toBe(true);
    expect(
      CopyBoard.safeParse({
        canvas: { orientation: 'landscape', background: 'white', placements: [] },
      }).success,
    ).toBe(true);
  });

  it('describes an export and the export switch', () => {
    expect(
      BoardExport.safeParse({
        id: '00000000-0000-4000-8000-000000000003',
        board_id: '00000000-0000-4000-8000-000000000002',
        status: 'ready',
        progress_done: 9,
        progress_total: 9,
        page_count: 2,
        byte_size: 2_400_000,
        file_name: 'Living room, Sector 56, Tatva board.pdf',
        url: 'https://example.invalid/x',
        url_expires_at: '2026-11-01T10:00:00.000Z',
        failure_reason: null,
        created_at: '2026-11-01T09:50:00.000Z',
      }).success,
    ).toBe(true);
    expect(
      BoardExportSetting.safeParse({
        enabled: false,
        url_ttl_seconds: 600,
        sweep_after_minutes: 30,
      }).success,
    ).toBe(true);
  });

  it('registers the canvas error codes', () => {
    expect(ERROR_STATUS.BOARD_CANVAS_CONFLICT).toBe(409);
    expect(ERROR_STATUS.BOARD_CANVAS_LIMIT_REACHED).toBe(422);
    expect(ERROR_STATUS.BOARD_CANVAS_INVALID).toBe(422);
    expect(ERROR_STATUS.BOARD_EXPORT_NOT_FOUND).toBe(404);
  });
});
