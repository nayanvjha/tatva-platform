import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ROOM_ANALYSIS_JSON_SCHEMA,
  RoomAnalysis,
  RoomFindingDetails,
  type StructuredRequest,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { FAKE_OUTPUTS, FakeAdapter } from './fake';
import { INTAKE_FIXTURES, intakeFixture } from './intake-fixtures';
import { checkSchema, type JsonSchema } from './validate';

const SCHEMA = ROOM_ANALYSIS_JSON_SCHEMA as unknown as JsonSchema;
const FIXTURE_DIR = join(__dirname, '../../../apps/api/test/ai/fixtures');

const req = (sha256: string): StructuredRequest => ({
  capability: 'room_analysis',
  model_id: 'fake-vision-1',
  prompt_version: '0.0.0-skeleton',
  system: 'sys',
  user_text: '',
  images: [
    {
      file_id: '00000000-0000-4000-8000-000000000001',
      url: 'https://s/x',
      mime: 'image/png',
      width: 16,
      height: 16,
      sha256,
    },
  ],
  schema: {},
  max_output_tokens: 500,
});

/** EC-008: the fake adds `details` beside the RoomAnalysis fields; the worker strips them before storing. */
function withoutDetails(output: unknown): { analysis: RoomAnalysis; details: unknown } {
  const { details, ...rest } = output as Record<string, unknown>;
  return { analysis: RoomAnalysis.parse(rest), details };
}

describe('fake room analysis (TB-2, D-TB-13)', () => {
  it('returns the RoomAnalysis shape, valid against the contract and its stored JSON schema', async () => {
    expect(RoomAnalysis.safeParse(FAKE_OUTPUTS.room_analysis).success).toBe(true);
    expect(checkSchema(FAKE_OUTPUTS.room_analysis, SCHEMA)).toEqual([]);
    const out = await new FakeAdapter().analyseImage(req('a'.repeat(64)));
    const { analysis, details } = withoutDetails(out.output);
    expect(analysis).toEqual(FAKE_OUTPUTS.room_analysis);
    expect(RoomFindingDetails.safeParse(details).success).toBe(true);
  });

  it('has seven image fixtures, one per result the service decides', () => {
    expect(INTAKE_FIXTURES.map((f) => f.name)).toEqual([
      'ok',
      'too-dark',
      'blurred',
      'too-close',
      'person',
      'document',
      'not-a-room',
    ]);
    expect(new Set(INTAKE_FIXTURES.map((f) => f.sha256)).size).toBe(7);
  });

  it('selects each result by the image sha256', async () => {
    const fake = new FakeAdapter();
    for (const f of INTAKE_FIXTURES) {
      const out = withoutDetails((await fake.analyseImage(req(f.sha256))).output).analysis;
      expect({ name: f.name, refusal: out.refusal, warnings: out.warnings }).toEqual({
        name: f.name,
        refusal: f.refusal,
        warnings: f.warnings,
      });
      if (f.refusal) expect(out.room_type).toBeNull();
      expect(out.contains_document).toBe(f.refusal === 'document');
      expect(intakeFixture(f.sha256)).toBe(f);
    }
    expect(intakeFixture('b'.repeat(64))).toBeUndefined();
  });

  it('matches the committed fixture files byte for byte', () => {
    for (const f of INTAKE_FIXTURES) {
      const bytes = readFileSync(join(FIXTURE_DIR, f.file));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(f.sha256);
    }
  });
});

describe('checkSchema anyOf (nullable fields in the RoomAnalysis schema)', () => {
  it('checks nullable enums instead of skipping them', () => {
    const base = FAKE_OUTPUTS.room_analysis as Record<string, unknown>;
    expect(checkSchema({ ...base, room_type: null }, SCHEMA)).toEqual([]);
    expect(checkSchema({ ...base, room_type: 'spaceship' }, SCHEMA)).toEqual([
      { path: '$.room_type', rule: 'enum' },
    ]);
    expect(checkSchema({ ...base, refusal: 'too_dark' }, SCHEMA)).toEqual([
      { path: '$.refusal', rule: 'enum' },
    ]);
    expect(checkSchema({ ...base, refusal: 7 }, SCHEMA)).toEqual([
      { path: '$.refusal', rule: 'any_of' },
    ]);
  });
});
