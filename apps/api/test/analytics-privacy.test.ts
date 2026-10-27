import {
  CLIENT_EVENT_ENTITY,
  CLIENT_EVENT_PROPS,
  SERVER_EVENT_ENTITY,
  SERVER_EVENT_PROPS,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

/**
 * MB-7 privacy scan (prompt 08 section 5.4, blocking): every analytics event property is an id, a
 * count, a boolean, an enum or a short pattern-checked token. It fails on any free-text string, a
 * string that may exceed 64 characters, or a property named like personal content.
 */

type Finding = { event: string; prop: string; reason: string };

const NAMED_LIKE_TEXT =
  /(^|_)(name|text|query|q|note|caption|title|description|phone|email|address|body|message)($|_)/;

/** The underlying schema without optional, nullable, default and pipe wrappers. */
function core(schema: z.ZodType): z.ZodType {
  let s = schema as unknown as { _zod: { def: Record<string, unknown> } };
  for (let i = 0; i < 10; i += 1) {
    const def = s._zod.def;
    const type = def.type as string;
    if (type === 'optional' || type === 'nullable' || type === 'default' || type === 'readonly') {
      s = def.innerType as typeof s;
    } else if (type === 'pipe') {
      s = def.in as typeof s;
    } else break;
  }
  return s as unknown as z.ZodType;
}

function scanValue(event: string, prop: string, schema: z.ZodType, out: Finding[]): void {
  const s = core(schema) as unknown as {
    _zod: { def: Record<string, unknown>; bag: Record<string, unknown> };
    format?: string | null;
    maxLength?: number | null;
  };
  const type = s._zod.def.type as string;
  if (type === 'array') {
    scanValue(event, prop, s._zod.def.element as z.ZodType, out);
    return;
  }
  if (type === 'union') {
    for (const option of s._zod.def.options as z.ZodType[]) scanValue(event, prop, option, out);
    return;
  }
  if (type === 'object') {
    const shape = s._zod.def.shape as Record<string, z.ZodType>;
    for (const [key, child] of Object.entries(shape))
      scanValue(event, `${prop}.${key}`, child, out);
    return;
  }
  if (type !== 'string') return; // numbers, booleans, enums and literals carry no text
  const format = s.format ?? (s._zod.bag.format as string | undefined) ?? null;
  const patterns = s._zod.bag.patterns as Set<unknown> | undefined;
  const maxLength = (s._zod.bag.maximum as number | undefined) ?? s.maxLength ?? null;
  const leaf = prop.split('.').at(-1)!;
  if (format === 'uuid') {
    if (!/(^|_)id$|_ids?$/.test(leaf) && leaf !== 'id') {
      out.push({ event, prop, reason: 'uuid outside an *_id prop' });
    }
    return;
  }
  if (format === 'datetime') return;
  const checks = ((s._zod.def.checks as { _zod: { def: Record<string, unknown> } }[]) ?? []).map(
    (c) => c._zod.def,
  );
  const regexes = [
    ...checks.filter((c) => c.format === 'regex').map((c) => c.pattern as RegExp),
    ...((patterns ? [...patterns] : []) as RegExp[]),
  ];
  if (regexes.length > 0) {
    // A token: anchored at both ends with bounded repetition only, so it cannot carry a sentence.
    for (const re of regexes) {
      const src = re.source;
      const bounded = src.startsWith('^') && src.endsWith('$') && !/[*+]/.test(src);
      const widest = Math.max(0, ...[...src.matchAll(/\{\d+,(\d+)\}/g)].map((m) => Number(m[1])));
      if (!bounded) out.push({ event, prop, reason: 'unbounded pattern string' });
      else if (widest > 64 || (maxLength !== null && maxLength > 64)) {
        out.push({ event, prop, reason: 'pattern string longer than 64' });
      }
    }
    return;
  }
  out.push({ event, prop, reason: 'free-text string' });
}

/** Findings for one catalogue: names like personal content, free text and over-long strings. */
export function scanCatalogue(catalogue: Record<string, z.ZodType>): Finding[] {
  const out: Finding[] = [];
  for (const [event, schema] of Object.entries(catalogue)) {
    const shape = (core(schema) as unknown as { _zod: { def: { shape?: object } } })._zod.def
      .shape as Record<string, z.ZodType> | undefined;
    for (const [prop, child] of Object.entries(shape ?? {})) {
      // The name rule applies to strings: `text_length` is a count, `has_note` a boolean.
      const kind = (core(child) as unknown as { _zod: { def: { type: string } } })._zod.def.type;
      if (NAMED_LIKE_TEXT.test(prop) && (kind === 'string' || kind === 'array')) {
        out.push({ event, prop, reason: 'named like personal content' });
      }
      scanValue(event, prop, child, out);
    }
  }
  return out;
}

const PII_SAMPLES = ['+919812345670', 'asha@example.com', 'Asha Mehta', '3 BHK in Sector 56'];

describe('analytics privacy scan (MB-7, prompt 08 section 5.4)', () => {
  it('finds no free text, long strings or personal names in the client catalogue', () => {
    expect(scanCatalogue(CLIENT_EVENT_PROPS as Record<string, z.ZodType>)).toEqual([]);
  });

  it('finds no free text, long strings or personal names in the server catalogue', () => {
    expect(scanCatalogue(SERVER_EVENT_PROPS as Record<string, z.ZodType>)).toEqual([]);
  });

  it('fails when a query string prop is planted', () => {
    const planted = {
      ideas_search_submitted: z.object({ chip_count: z.number(), query: z.string() }).strict(),
    };
    const findings = scanCatalogue(planted);
    expect(findings.map((f) => f.reason)).toEqual([
      'named like personal content',
      'free-text string',
    ]);
  });

  it('refuses phone numbers, emails and names in every MB-7 event payload', () => {
    const mb7 = [
      'canvas_feed_viewed',
      'idea_opened',
      'idea_saved',
      'ideas_search_submitted',
      'board_opened',
      'prefs_set',
      'prefs_cleared',
    ] as const;
    for (const name of mb7) {
      const schema = CLIENT_EVENT_PROPS[name] as unknown as z.ZodType;
      for (const sample of PII_SAMPLES) {
        expect(schema.safeParse({ text: sample }).success).toBe(false);
        expect(schema.safeParse({ name: sample }).success).toBe(false);
      }
    }
    for (const name of ['idea_impression', 'ideas_search_results'] as const) {
      const schema = SERVER_EVENT_PROPS[name] as unknown as z.ZodType;
      for (const sample of PII_SAMPLES) {
        expect(schema.safeParse({ query: sample }).success).toBe(false);
      }
    }
  });

  it('stores only content ids as the event entity, never another member', () => {
    const entities = [
      ...Object.values(CLIENT_EVENT_ENTITY),
      ...Object.values(SERVER_EVENT_ENTITY).filter((v): v is string => v !== null),
    ];
    for (const key of entities) {
      expect(key).toMatch(/_id$/);
      expect(key).not.toMatch(/^(user|member|homeowner|phone)_id$/);
    }
  });
});
