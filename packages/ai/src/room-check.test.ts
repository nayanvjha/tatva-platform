import { describe, expect, it } from 'vitest';
import { FAKE_OUTPUTS, FakeAdapter } from './fake';
import {
  ROOM_CHECK_PROMPT_VERSION,
  ROOM_CHECK_SYSTEM_J1,
  parseJudgement,
  roomCheckUserText,
} from './room-check';

describe('room_check judge j1 (ARD 12)', () => {
  it('names no provider or model and quotes the brief', () => {
    expect(ROOM_CHECK_PROMPT_VERSION).toBe('j1');
    for (const word of ['gemini', 'openai', 'gpt', 'fal', 'claude'])
      expect(ROOM_CHECK_SYSTEM_J1.toLowerCase()).not.toContain(word);
    expect(ROOM_CHECK_SYSTEM_J1).not.toMatch(/—/);
    const text = roomCheckUserText({
      brief: 'Warm <b>teak</b>',
      preservation: 'strict',
      kind: 'redesign',
      referenceRoles: [],
    });
    expect(text).toContain('<<<Warm  b teak /b >>>');
    expect(text).not.toMatch(/<b>/);
  });

  it('parses the fake judgement and refuses an invalid one', async () => {
    const res = await new FakeAdapter().generateText({
      capability: 'room_check',
      model_id: 'fake',
      prompt_version: 'j1',
      system: ROOM_CHECK_SYSTEM_J1,
      user_text: 'x',
      images: [],
      schema: {},
      max_output_tokens: 400,
    });
    expect(parseJudgement(res.output)).toEqual(FAKE_OUTPUTS.room_check);
    expect(parseJudgement({ ...FAKE_OUTPUTS.room_check, realism: 9 })).toBeNull();
    expect(parseJudgement({ ...FAKE_OUTPUTS.room_check, failures: ['bad_code'] })).toBeNull();
    expect(parseJudgement(null)).toBeNull();
  });
});
