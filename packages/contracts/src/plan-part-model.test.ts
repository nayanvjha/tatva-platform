import { describe, expect, it } from 'vitest';
import {
  PART_MODEL_STEP_JSON_SCHEMA,
  PART_MODEL_TOOLS,
  PartModelStep,
  PlanToolCall,
  relaxedJsonSchema,
} from './index';
import { z } from './zod';

// AHS-P02.7 part A: the `part_model` step, its tools and the relaxed schema sent to the model.

const len = (value: number, quote: string) => ({ value, unit: 'mm', quote });
const step = (tool_calls: unknown[], extra: Record<string, unknown> = {}) => ({
  reply: 'Here is the table.',
  ask: null,
  tool_calls,
  route: null,
  flags: { injection_suspected: false },
  ...extra,
});
const spec = {
  name: 'propose_part_spec',
  args: {
    object_id: 'table_1',
    family: 'table',
    changes: [{ param: 'table_height', value: len(450, '450 mm') }],
  },
};

/** Every string-typed node of a JSON schema with the path that leads to it. */
function strings(node: unknown, path: string, out: [string, Record<string, unknown>][]) {
  if (Array.isArray(node)) node.forEach((n, i) => strings(n, `${path}[${i}]`, out));
  else if (node && typeof node === 'object') {
    const o = node as Record<string, unknown>;
    if (o.type === 'string') out.push([path, o]);
    for (const [k, v] of Object.entries(o)) strings(v, `${path}.${k}`, out);
  }
  return out;
}

describe('part_model step', () => {
  it('accepts a proposal, a question and a placement route', () => {
    expect(PartModelStep.safeParse(step([spec])).success).toBe(true);
    expect(PartModelStep.safeParse(step([], { ask: 'How tall should it be?' })).success).toBe(true);
    expect(PartModelStep.safeParse(step([], { route: 'placement' })).success).toBe(true);
  });

  it('refuses parts, a plan tool, two calls and an unknown param', () => {
    const withParts = { ...spec, args: { ...spec.args, parts: [] } };
    expect(PartModelStep.safeParse(step([withParts])).success).toBe(false);
    const planTool = { name: 'rename_room', args: { room_id: 'room1', name: 'Den' } };
    expect(PartModelStep.safeParse(step([planTool])).success).toBe(false);
    expect(PartModelStep.safeParse(step([spec, spec])).success).toBe(false);
    const bad = {
      ...spec,
      args: { ...spec.args, changes: [{ param: 'leg_colour', value: len(1, '1') }] },
    };
    expect(PartModelStep.safeParse(step([bad])).success).toBe(false);
  });

  it('the part tools are PlanToolCall members', () => {
    for (const name of PART_MODEL_TOOLS)
      expect(PlanToolCall.options.some((o) => o.shape.name.value === name)).toBe(true);
    expect(PlanToolCall.safeParse(spec).success).toBe(true);
  });

  it('the relaxed schema is the zod schema without limits and with anyOf', () => {
    expect(PART_MODEL_STEP_JSON_SCHEMA).toEqual(relaxedJsonSchema(z.toJSONSchema(PartModelStep)));
    const text = JSON.stringify(PART_MODEL_STEP_JSON_SCHEMA);
    for (const k of [
      'minLength',
      'maxLength',
      'minimum',
      'maximum',
      'minItems',
      'maxItems',
      'oneOf',
    ])
      expect(text).not.toContain(`"${k}"`);
    // The limits stay in zod: an out-of-range length is refused on the way back.
    const huge = {
      ...spec,
      args: { ...spec.args, changes: [{ param: 'table_height', value: len(1e9, '1e9') }] },
    };
    expect(PartModelStep.safeParse(step([huge])).success).toBe(false);
  });

  it('has no free string field: only the reply, the question and the quotes are free text', () => {
    const free = strings(PART_MODEL_STEP_JSON_SCHEMA, '$', [])
      .filter(([, o]) => !('enum' in o) && !('const' in o) && !('pattern' in o))
      .map(([p]) =>
        p.replace(/\.anyOf\[\d+\]/g, '').replace(/\.(properties|items|prefixItems)/g, ''),
      );
    expect([...new Set(free)].sort()).toEqual(
      ['$.ask', '$.reply', '$.tool_calls.args.changes.value.quote'].sort(),
    );
    const text = JSON.stringify(PART_MODEL_STEP_JSON_SCHEMA);
    expect(text).not.toMatch(/"(url|path|code|program|script|parts)"/);
  });
});
