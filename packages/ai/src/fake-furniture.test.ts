import { FurnitureSpecModelOutput } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { FakeAdapter } from './fake';
import { fakeFurnitureSpec } from './fake-furniture';
import { copyFurnitureSpec, furnitureSpecIssues, OUTPUT_HOOKS } from './hooks';

const TEXT = [
  'Make the furniture spec.',
  'Category: chair',
  'Materials you may name: oak, teak-honey',
  'Parts: frame, seat, back',
].join('\n');

describe('AI3-09 furniture_spec fake and hook', () => {
  it('answers a schema-valid spec that passes its own hook', () => {
    const out = fakeFurnitureSpec(TEXT);
    expect(FurnitureSpecModelOutput.safeParse(out).success).toBe(true);
    expect(out.materials).toEqual([{ part: 'frame', key: 'oak' }]);
    expect(out.values.every((v) => !v.from_member)).toBe(true);
    expect(OUTPUT_HOOKS.furniture_spec!(out, {})).toEqual([]);
  });

  it('is what the fake adapter returns for the capability', async () => {
    const res = await new FakeAdapter().generateText({
      capability: 'furniture_spec',
      model_id: 'fake-text-1',
      prompt_version: 'p1',
      system: 's',
      user_text: TEXT,
      images: [],
      schema: {},
      max_output_tokens: 100,
    });
    expect(res.output).toEqual(fakeFurnitureSpec(TEXT));
  });

  it('refuses a size or a price in words and a safety claim', () => {
    const base = fakeFurnitureSpec(TEXT);
    expect(furnitureSpecIssues({ ...base, title: 'Chair 450 mm high' })).toEqual([
      { path: '$.title', rule: 'measurement' },
    ]);
    expect(
      furnitureSpecIssues({ ...base, title: 'Chair for Rs 9000' }).map((i) => i.rule),
    ).toContain('money');
    expect(furnitureSpecIssues({ ...base, extra: 1 }).map((i) => i.rule)).toEqual(['schema']);
    expect(
      OUTPUT_HOOKS.furniture_spec!({ ...base, title: 'A structurally safe chair' }, {}).map(
        (i) => i.rule,
      ),
    ).toContain('certification_claim');
  });

  it('empties a text value that carries a size before the hook', () => {
    const base = fakeFurnitureSpec(TEXT);
    const copied = copyFurnitureSpec({
      ...base,
      values: [{ parameter: 'joint_types', number: null, text: '8 mm dowels', from_member: true }],
    }) as FurnitureSpecModelOutput;
    expect(copied.values[0]!.text).toBeNull();
    expect(furnitureSpecIssues(copied)).toEqual([]);
  });
});
