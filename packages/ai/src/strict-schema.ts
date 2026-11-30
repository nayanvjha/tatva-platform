/**
 * AI3-01: converts a stored JSON schema (`ai_prompts.schema`) into the subset the Claude API
 * enforces natively (`output_config.format`, type `json_schema`).
 *
 * The API requires `additionalProperties: false` on every object and does not support numeric,
 * string-length, pattern or complex array constraints, or recursive schemas. Removed constraints are
 * not lost: they are written into the property's `description` so the model still reads them, and
 * the existing business checks (`validate.ts`, output hooks) still enforce them after parsing.
 */

/** Keywords the native structured output does not accept; their meaning moves to `description`. */
const MOVED_KEYWORDS = [
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'maxItems',
  'uniqueItems',
  'pattern',
  'minProperties',
  'maxProperties',
] as const;

/** String formats the API supports; any other `format` moves to `description`. */
const SUPPORTED_FORMATS = new Set([
  'date-time',
  'time',
  'date',
  'duration',
  'email',
  'hostname',
  'uri',
  'ipv4',
  'ipv6',
  'uuid',
]);

/** Thrown when a schema cannot be expressed natively (the caller falls back to the legacy mode). */
export class UnsupportedSchemaError extends Error {
  constructor(reason: string) {
    super(`unsupported_schema: ${reason}`);
    this.name = 'UnsupportedSchemaError';
  }
}

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function words(key: string, value: unknown): string {
  switch (key) {
    case 'minLength':
      return `at least ${String(value)} characters`;
    case 'maxLength':
      return `at most ${String(value)} characters`;
    case 'minimum':
      return `at least ${String(value)}`;
    case 'maximum':
      return `at most ${String(value)}`;
    case 'exclusiveMinimum':
      return `more than ${String(value)}`;
    case 'exclusiveMaximum':
      return `less than ${String(value)}`;
    case 'multipleOf':
      return `a multiple of ${String(value)}`;
    case 'minItems':
      return `at least ${String(value)} items`;
    case 'maxItems':
      return `at most ${String(value)} items`;
    case 'uniqueItems':
      return value === true ? 'items must not repeat' : '';
    case 'pattern':
      return `must match the pattern ${String(value)}`;
    case 'minProperties':
      return `at least ${String(value)} keys`;
    case 'maxProperties':
      return `at most ${String(value)} keys`;
    case 'format':
      return `format ${String(value)}`;
    default:
      return '';
  }
}

/** Every `$ref` target name inside a node (used for the recursion check). */
function refsIn(node: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(node)) node.forEach((n) => refsIn(n, out));
  else if (isObject(node)) {
    for (const [k, v] of Object.entries(node)) {
      if (k === '$ref' && typeof v === 'string') out.add(v.split('/').pop() ?? v);
      else refsIn(v, out);
    }
  }
  return out;
}

function assertNotRecursive(root: Json): void {
  const defs = {
    ...(isObject(root.$defs) ? root.$defs : {}),
    ...(isObject(root.definitions) ? root.definitions : {}),
  };
  const graph = new Map(Object.entries(defs).map(([name, def]) => [name, refsIn(def)]));
  const visiting = new Set<string>();
  const done = new Set<string>();
  const visit = (name: string): void => {
    if (done.has(name)) return;
    if (visiting.has(name)) throw new UnsupportedSchemaError(`recursive $ref ${name}`);
    visiting.add(name);
    for (const next of graph.get(name) ?? []) visit(next);
    visiting.delete(name);
    done.add(name);
  };
  for (const name of graph.keys()) visit(name);
}

function convert(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(convert);
  if (!isObject(node)) return node;
  const out: Json = {};
  const notes: string[] = [];
  for (const [key, value] of Object.entries(node)) {
    if ((MOVED_KEYWORDS as readonly string[]).includes(key)) {
      const w = words(key, value);
      if (w) notes.push(w);
      continue;
    }
    if (key === 'minItems') {
      // 0 and 1 are supported; larger minimums move to the description.
      if (typeof value === 'number' && value <= 1) out[key] = value;
      else notes.push(words(key, value));
      continue;
    }
    if (key === 'format' && typeof value === 'string' && !SUPPORTED_FORMATS.has(value)) {
      notes.push(words(key, value));
      continue;
    }
    if (key === 'properties' && isObject(value)) {
      out[key] = Object.fromEntries(Object.entries(value).map(([p, s]) => [p, convert(s)]));
      continue;
    }
    if (key === 'additionalProperties') continue; // always false below for objects
    // `oneOf` is not supported natively; `anyOf` is the closest form (the exclusive "one of" is
    // still checked by the business validators after parsing). Verified on staging, 27 Nov 2026.
    if (key === 'oneOf') {
      out.anyOf = convert(value);
      continue;
    }
    out[key] = convert(value);
  }
  const isObjectSchema =
    out.type === 'object' ||
    (Array.isArray(out.type) && out.type.includes('object')) ||
    isObject(out.properties);
  if (isObjectSchema) out.additionalProperties = false;
  if (notes.length > 0) {
    const base =
      typeof out.description === 'string' && out.description.length > 0
        ? `${out.description} `
        : '';
    out.description = `${base}(${notes.join('; ')})`;
  }
  return out;
}

/** The API limit on union-typed parameters (type arrays or `anyOf`), read from its 400 answer. */
export const MAX_UNION_PARAMETERS = 16;

const TYPE_KEYS = ['type', 'enum', 'const', 'anyOf', 'allOf', '$ref', 'properties', 'items'];

/** Every schema node reached through `properties` or `items` (the parameters the API counts). */
function* parameterNodes(node: unknown): Generator<Json> {
  if (!isObject(node)) return;
  if (isObject(node.properties))
    for (const child of Object.values(node.properties)) {
      if (isObject(child)) yield child;
      yield* parameterNodes(child);
    }
  if (isObject(node.items)) {
    yield node.items;
    yield* parameterNodes(node.items);
  }
  for (const key of ['anyOf', 'allOf'])
    if (Array.isArray(node[key])) for (const n of node[key] as unknown[]) yield* parameterNodes(n);
  for (const key of ['$defs', 'definitions'])
    if (isObject(node[key])) for (const n of Object.values(node[key])) yield* parameterNodes(n);
}

/**
 * The native-mode schema for a stored schema. Pure; never mutates its input.
 * Throws `UnsupportedSchemaError` when the API cannot take the schema, so the caller stays on the
 * legacy mode: a recursive schema, a property with no type at all (the API refuses "any value"), or
 * more than `MAX_UNION_PARAMETERS` union-typed parameters (staging check, 27 Nov 2026).
 */
export function toStrictSchema(schema: Record<string, unknown>): Record<string, unknown> {
  if (!isObject(schema)) throw new UnsupportedSchemaError('not an object');
  if (!TYPE_KEYS.some((k) => k in schema)) throw new UnsupportedSchemaError('untyped root');
  assertNotRecursive(schema);
  const out = convert(schema) as Record<string, unknown>;
  let unions = 0;
  for (const node of parameterNodes(out)) {
    if (!TYPE_KEYS.some((k) => k in node)) throw new UnsupportedSchemaError('untyped property');
    if ((Array.isArray(node.type) && node.type.length > 1) || Array.isArray(node.anyOf))
      unions += 1;
  }
  if (unions > MAX_UNION_PARAMETERS)
    throw new UnsupportedSchemaError(`${unions} union parameters (limit ${MAX_UNION_PARAMETERS})`);
  return out;
}

/**
 * Which capabilities use native structured output, from `ANTHROPIC_NATIVE_SCHEMA`: a comma list of
 * capability names, `all`, or empty (the default: every capability stays on the legacy mode, so live
 * traffic changes only when a capability is named, one at a time).
 */
export function nativeSchemaCapabilities(value: string | undefined): ReadonlySet<string> | 'all' {
  const v = (value ?? '').trim();
  if (v === 'all') return 'all';
  return new Set(
    v
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0),
  );
}
