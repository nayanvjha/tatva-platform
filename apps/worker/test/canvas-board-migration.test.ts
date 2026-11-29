import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCanvasBoardMigration } from '../src/content/canvas-board-migration';

/**
 * G-13 J-56: A4 boards become `board_a4` documents with one frame (only while the switch is on); the
 * board rows are untouched; a second run makes nothing; a placement whose item has gone is skipped.
 */
type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
let owner: string;
let board: string;

beforeAll(async () => {
  temp = await createTempDatabase();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role) VALUES ('+919800013001', 'Asha Rao', 'active', 'homeowner') RETURNING id`;
  owner = u!.id;
  const [b] = await temp.sql<
    { id: string }[]
  >`INSERT INTO boards (owner_user_id, name) VALUES (${owner}, 'Kitchen ideas') RETURNING id`;
  board = b!.id;
  const [note] = await temp.sql<{ id: string }[]>`
    INSERT INTO board_items (board_id, kind, note_text, added_by_user_id) VALUES (${board}, 'note', 'Brass handles', ${owner}) RETURNING id`;
  const placements = [
    {
      id: 'p1',
      kind: 'item',
      item_id: note!.id,
      x: 20,
      y: 20,
      w: 200,
      h: 150,
      crop: null,
      keep_proportions: true,
      caption: false,
    },
    {
      id: 'p2',
      kind: 'label',
      text: 'Our kitchen',
      font: 'display',
      size: 'l',
      colour: 'ink',
      align: 'left',
      caption: false,
      x: 20,
      y: 400,
      w: 300,
      h: 40,
    },
    {
      id: 'p3',
      kind: 'item',
      item_id: '00000000-0000-4000-8000-000000000000',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      crop: null,
      keep_proportions: true,
      caption: false,
    },
  ];
  await temp.sql`INSERT INTO board_canvases (board_id, version, placements) VALUES (${board}, 3, ${JSON.stringify(placements)}::jsonb)`;
});
afterAll(async () => {
  await temp?.drop();
});

const flag = (on: boolean) =>
  temp.sql`UPDATE settings SET value = ${JSON.stringify({ enabled: on })}::jsonb WHERE key = 'features.canvas_web'`;

describe('J-56', () => {
  it('does nothing while the switch is off', async () => {
    await flag(false);
    expect(await runCanvasBoardMigration(temp.sql)).toMatchObject({
      skipped_off: true,
      documents: 0,
    });
  });

  it('makes one board_a4 document with one landscape frame; the board is untouched; idempotent', async () => {
    await flag(true);
    const before =
      await temp.sql`SELECT version, placements, updated_at FROM board_canvases WHERE board_id = ${board}`;
    const r = await runCanvasBoardMigration(temp.sql);
    expect(r).toMatchObject({
      documents: 1,
      elements: 3,
      skipped_placements: [{ board_id: board, placement_ids: ['p3'] }],
    });
    const [d] = await temp.sql<{ id: string; kind: string; title: string }[]>`
      SELECT id, kind, title FROM canvas_documents WHERE source_board_id = ${board}`;
    expect(d).toMatchObject({ kind: 'board_a4', title: 'Kitchen ideas' });
    const els = await temp.sql<
      {
        type: string;
        w: number;
        h: number;
        parent_id: string | null;
        props: Record<string, unknown>;
      }[]
    >`
      SELECT type, w, h, parent_id, props FROM canvas_elements WHERE document_id = ${d!.id} ORDER BY z`;
    expect(els.map((e) => e.type)).toEqual(['frame', 'image', 'text']);
    expect([els[0]!.w, els[0]!.h]).toEqual([842, 595]);
    expect(els[2]!.props).toMatchObject({ text: 'Our kitchen', font: 'display' });
    expect(
      await temp.sql`SELECT version, placements, updated_at FROM board_canvases WHERE board_id = ${board}`,
    ).toEqual(before);
    expect((await runCanvasBoardMigration(temp.sql)).documents).toBe(0);
  });
});
