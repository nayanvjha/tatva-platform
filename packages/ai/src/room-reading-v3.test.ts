import {
  ROOM_ANALYSIS_JSON_SCHEMA,
  ROOM_ANALYSIS_V2_JSON_SCHEMA,
  ROOM_ANALYSIS_V3_JSON_SCHEMA,
  RoomAnalysis,
  RoomAnalysisV3,
  RoomFindingDetails,
  deriveRoomFindings,
  type RoomReadingV3,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { FAKE_OUTPUTS, FAKE_ROOM_V3, FakeAdapter } from './fake';
import {
  OUTPUT_COPIES,
  OUTPUT_HOOKS,
  alignConfidenceBands,
  rebuildOpeningsFromV3,
  roomReadingV3Issues,
} from './hooks';
import { INTAKE_FIXTURES } from './intake-fixtures';
import { validateOutput, type JsonSchema } from './validate';

/** ARD 05: the room reading v3 hook rules and the fake v3 reading (prompt 05 section I, ai). */

const v3Output = (v3: RoomReadingV3 = FAKE_ROOM_V3) => ({
  ...FAKE_OUTPUTS.room_analysis,
  details: deriveRoomFindings(v3),
  v3,
});
const rules = (o: unknown) => roomReadingV3Issues(o).map((i) => i.rule);

describe('roomReadingV3Issues', () => {
  it('passes the fake v3 output (boxes and scores are numbers, not measurements)', () => {
    expect(roomReadingV3Issues(v3Output())).toEqual([]);
    expect(OUTPUT_HOOKS.room_analysis!(v3Output())).toEqual([]);
  });

  it('measurement: "3 m wide window" in a note is blocked', () => {
    const o = v3Output({ ...FAKE_ROOM_V3, uncertainty_notes: ['A 3 m wide window on the left'] });
    expect(rules(o)).toEqual(['measurement']);
    expect(OUTPUT_HOOKS.room_analysis!(o).map((i) => i.rule)).toEqual(['measurement']);
  });

  it('box_range: a box past 1 or inverted is blocked', () => {
    const past = v3Output({
      ...FAKE_ROOM_V3,
      windows: [
        { ...FAKE_ROOM_V3.windows[0]!, box: [0.2, 0.1, 1.2, 0.5] },
        FAKE_ROOM_V3.windows[1]!,
      ],
    });
    expect(rules(past)).toEqual(['box_range']);
    const inverted = v3Output({
      ...FAKE_ROOM_V3,
      furniture: [{ ...FAKE_ROOM_V3.furniture[0]!, box: [0.7, 0.5, 0.3, 0.85] }],
    });
    expect(rules(inverted)).toEqual(['box_range']);
    const horizon = v3Output({
      ...FAKE_ROOM_V3,
      camera: { ...FAKE_ROOM_V3.camera, horizon_y: 1.4 },
    });
    expect(rules(horizon)).toEqual(['box_range']);
  });

  it('confidence_band: high with 0.3 is blocked', () => {
    const o = v3Output({
      ...FAKE_ROOM_V3,
      floor: { ...FAKE_ROOM_V3.floor, confidence: { level: 'high', score: 0.3 } },
    });
    expect(rules(o)).toEqual(['confidence_band']);
  });

  it('ARD 12: the copy step aligns an edge score to its word, so "low" with 0.4 no longer blocks', () => {
    const o = v3Output({
      ...FAKE_ROOM_V3,
      materials: FAKE_ROOM_V3.materials.map((m, i) =>
        i === 0 ? { ...m, confidence: { level: 'low' as const, score: 0.4 } } : m,
      ),
      floor: { ...FAKE_ROOM_V3.floor, confidence: { level: 'high', score: 0.3 } },
    });
    expect(rules(o)).toContain('confidence_band');
    const copied = OUTPUT_COPIES.room_analysis!(o, {}) as typeof o;
    expect(OUTPUT_HOOKS.room_analysis!(copied)).toEqual([]);
    expect(copied.v3.materials[0]!.confidence).toEqual({ level: 'low', score: 0.39 });
    expect(copied.v3.floor.confidence).toEqual({ level: 'high', score: 0.7 });
    // The original is untouched and a measurement still blocks after the copy.
    expect(o.v3.floor.confidence.score).toBe(0.3);
    const measured = v3Output({ ...FAKE_ROOM_V3, uncertainty_notes: ['A 3 m wide window'] });
    expect(rules(OUTPUT_COPIES.room_analysis!(measured, {}))).toEqual(['measurement']);
    expect(alignConfidenceBands({ level: 'medium', score: 0.9 })).toEqual({
      level: 'medium',
      score: 0.69,
    });
    expect(OUTPUT_COPIES.room_analysis!({ room_type: 'living' }, {})).toEqual({
      room_type: 'living',
    });
  });

  it('reserved_filled: a filled extensions.depth is blocked', () => {
    const o = v3Output({
      ...FAKE_ROOM_V3,
      extensions: { segmentation: null, depth: { map: 'x' } as unknown as null },
    });
    expect(rules(o)).toEqual(['reserved_filled']);
  });

  it('AIA-1: a v2 openings count that differs from v3 no longer blocks; the copy rebuilds it', () => {
    const o = { ...v3Output(), details: { ...deriveRoomFindings(FAKE_ROOM_V3), openings: [] } };
    expect(rules(o)).toEqual([]);
    expect(OUTPUT_HOOKS.room_analysis!(o)).toEqual([]);
    const copied = OUTPUT_COPIES.room_analysis!(o, {}) as typeof o;
    expect(copied.details.openings).toEqual(deriveRoomFindings(FAKE_ROOM_V3).openings);
    // The original is untouched.
    expect(o.details.openings).toEqual([]);
  });

  it('AIA-1: wall vents the model counted as openings are dropped from v2, so the reading stands', () => {
    const vents = [
      { kind: 'ventilator' as const, confidence: 'medium' as const },
      { kind: 'ventilator' as const, confidence: 'low' as const },
    ];
    const derived = deriveRoomFindings(FAKE_ROOM_V3);
    const o = { ...v3Output(), details: { ...derived, openings: [...derived.openings, ...vents] } };
    expect(o.details.openings.length).toBe(
      FAKE_ROOM_V3.windows.length + FAKE_ROOM_V3.doors.length + 2,
    );
    expect(rules(o)).toEqual([]);
    const copied = OUTPUT_COPIES.room_analysis!(o, {}) as typeof o;
    expect(copied.details.openings).toEqual(derived.openings);
    expect(copied.details.openings.length).toBe(
      FAKE_ROOM_V3.windows.length + FAKE_ROOM_V3.doors.length,
    );
    // The schema and every hook rule pass after the copy, so the run would store the reading.
    expect(OUTPUT_HOOKS.room_analysis!(copied)).toEqual([]);
    expect(RoomAnalysisV3.safeParse(copied).success).toBe(true);
    // More than ten v2 openings (a schema miss before) is cut to the v3 list too.
    const many = {
      ...o,
      details: { ...derived, openings: Array.from({ length: 14 }, () => vents[0]!) },
    };
    expect((OUTPUT_COPIES.room_analysis!(many, {}) as typeof o).details.openings).toEqual(
      derived.openings,
    );
  });

  it('AIA-1: other rules still block after the openings copy', () => {
    const o = v3Output({ ...FAKE_ROOM_V3, uncertainty_notes: ['A 3 m wide window on the left'] });
    expect(
      OUTPUT_HOOKS.room_analysis!(OUTPUT_COPIES.room_analysis!(o, {})).map((i) => i.rule),
    ).toEqual(['measurement']);
    expect(rebuildOpeningsFromV3({ room_type: 'living' })).toEqual({ room_type: 'living' });
    expect(rebuildOpeningsFromV3(null)).toBeNull();
  });

  it('a p1 or p2 output keeps the measurement check only', () => {
    const p2 = { ...FAKE_OUTPUTS.room_analysis, notes: ['About 10 ft across'] };
    expect(OUTPUT_HOOKS.room_analysis!(p2).map((i) => i.rule)).toEqual(['measurement']);
    expect(OUTPUT_HOOKS.room_analysis!(FAKE_OUTPUTS.room_analysis)).toEqual([]);
  });
});

describe('fake v3 room reading (local and test only)', () => {
  const call = (schema: unknown, sha256: string) =>
    new FakeAdapter().analyseImage({
      capability: 'room_analysis',
      model_id: 'fake-vision-1',
      prompt_version: 'p3',
      system: 'sys',
      user_text: '',
      images: [
        {
          file_id: '00000000-0000-4000-8000-000000000001',
          url: 'fake://x',
          mime: 'image/png',
          width: 16,
          height: 16,
          sha256,
        },
      ],
      schema: schema as JsonSchema,
      max_output_tokens: 4000,
    });
  const fixture = (name: string) => INTAKE_FIXTURES.find((f) => f.name === name)!;

  it('ok.png: a living room with two windows left, one door right, three furniture items', async () => {
    const res = await call(ROOM_ANALYSIS_V3_JSON_SCHEMA, fixture('ok').sha256);
    const schema = ROOM_ANALYSIS_V3_JSON_SCHEMA as unknown as JsonSchema;
    expect(validateOutput(res.output, schema).ok).toBe(true);
    const out = RoomAnalysisV3.parse(res.output);
    expect(out.v3.windows.map((w) => w.wall)).toEqual(['left', 'left']);
    expect(out.v3.doors.map((d) => d.wall)).toEqual(['right']);
    expect(out.v3.furniture.map((f) => f.category)).toEqual(['sofa', 'coffee-table', 'tv-unit']);
    expect(out.v3.furniture.every((f) => f.box !== null)).toBe(true);
    expect(out.details).toEqual(deriveRoomFindings(out.v3));
    expect(OUTPUT_HOOKS.room_analysis!(out)).toEqual([]);
  });

  it('is deterministic per fixture; refusals are empty and low; warnings soften high', async () => {
    for (const f of INTAKE_FIXTURES) {
      const a = await call(ROOM_ANALYSIS_V3_JSON_SCHEMA, f.sha256);
      const b = await call(ROOM_ANALYSIS_V3_JSON_SCHEMA, f.sha256);
      expect(a.output).toEqual(b.output);
      const out = RoomAnalysisV3.parse(a.output);
      expect(OUTPUT_HOOKS.room_analysis!(out), f.name).toEqual([]);
      if (f.refusal) {
        expect(out.v3.windows).toEqual([]);
        expect(out.v3.furniture).toEqual([]);
        expect(Object.values(out.v3.field_confidence).every((c) => c.level === 'low')).toBe(true);
      } else if (f.warnings.length > 0) {
        expect(JSON.stringify(out.v3)).not.toContain('"high"');
      }
    }
  });

  it('a p2 schema still gets v2 details and no v3; a p1 schema neither', async () => {
    const p2 = await call(ROOM_ANALYSIS_V2_JSON_SCHEMA, fixture('ok').sha256);
    expect('v3' in (p2.output as object)).toBe(false);
    expect(RoomFindingDetails.safeParse((p2.output as { details: unknown }).details).success).toBe(
      true,
    );
    const p1 = await call(ROOM_ANALYSIS_JSON_SCHEMA, fixture('ok').sha256);
    expect(RoomAnalysis.safeParse(p1.output).success).toBe(true);
  });
});
