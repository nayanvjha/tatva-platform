import {
  FAKE_OUTPUTS,
  FAKE_ROOM_DETAILS,
  FakeAdapter,
  validateOutput,
  type JsonSchema,
} from '@tatva/ai';
import {
  ROOM_ANALYSIS_JSON_SCHEMA,
  ROOM_ANALYSIS_V2_JSON_SCHEMA,
  RoomAnalysis,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { splitRoomFindings } from '../src/ai/run';

/** EC-008 (D-EC-0803): a room reading's `details` leave the output that installed app builds read. */
describe('room findings split (EC-008)', () => {
  const v2 = { ...FAKE_OUTPUTS.room_analysis, details: FAKE_ROOM_DETAILS };

  it('takes valid details off and leaves the RoomAnalysis shape', () => {
    const { output, findings } = splitRoomFindings(v2);
    expect(findings).toEqual(FAKE_ROOM_DETAILS);
    expect(RoomAnalysis.safeParse(output).success).toBe(true);
  });

  it('a p1 output has no findings and is kept as it is', () => {
    const { output, findings } = splitRoomFindings(FAKE_OUTPUTS.room_analysis);
    expect(findings).toBeNull();
    expect(output).toEqual(FAKE_OUTPUTS.room_analysis);
  });

  it('drops details that do not match, keeping the reading', () => {
    const { output, findings } = splitRoomFindings({
      ...FAKE_OUTPUTS.room_analysis,
      details: { walls_visible: 'twelve', openings: [] },
    });
    expect(findings).toBeNull();
    expect(RoomAnalysis.safeParse(output).success).toBe(true);
  });
});

describe('fake room reading (local and test only)', () => {
  const call = (schema: unknown) =>
    new FakeAdapter().analyseImage({
      capability: 'room_analysis',
      model_id: 'fake-vision-1',
      prompt_version: 'p2',
      system: 'sys',
      user_text: '',
      images: [
        {
          file_id: crypto.randomUUID(),
          url: 'fake://x',
          mime: 'image/png',
          width: 16,
          height: 16,
          sha256: 'a'.repeat(64),
        },
      ],
      schema: schema as JsonSchema,
      max_output_tokens: 1200,
    });

  it('answers the p2 schema with details and the p1 schema without', async () => {
    const p2 = await call(ROOM_ANALYSIS_V2_JSON_SCHEMA);
    expect(
      validateOutput(p2.output, ROOM_ANALYSIS_V2_JSON_SCHEMA as unknown as JsonSchema).ok,
    ).toBe(true);
    const p1 = await call(ROOM_ANALYSIS_JSON_SCHEMA);
    expect(validateOutput(p1.output, ROOM_ANALYSIS_JSON_SCHEMA as unknown as JsonSchema).ok).toBe(
      true,
    );
    expect('details' in (p1.output as object)).toBe(false);
  });
});
