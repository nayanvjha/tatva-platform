import type { PartModelStep } from '@tatva/contracts';

/**
 * AHS-P02.7: the fake `part_model` answer (local and test only). It reads the lines the API writes
 * (`Piece: table_1`, `Parts: none` or `Parts: table`) and the member message between `<<<` and
 * `>>>`, and answers one step: a placement route for "move", "place" or "turn"; a question when no
 * length is said; else one `propose_part_spec` (no parts yet) or `propose_part_edit` call whose
 * every value quotes the member's own words. Deterministic, never a real model.
 */
const LENGTH_RE = /(\d+(?:\.\d+)?)\s*(mm|cm|m|ft|in)\b/i;
const PARAM_WORDS: [RegExp, string][] = [
  [/\blegs?\b/i, 'leg_section'],
  [/\b(?:corners?|round(?:ed)?|radius)\b/i, 'corner_radius'],
  [/\bdrawer\b/i, 'drawer_width'],
  [/\b(?:thick(?:er|ness)?|thin(?:ner)?)\b|\btop\b/i, 'top_thickness'],
  [/\b(?:wide|wider|width|long|longer|length)\b/i, 'overall_width'],
  [/\b(?:deep|deeper|depth)\b/i, 'overall_depth'],
  [/\b(?:high|higher|height|tall|taller)\b/i, 'table_height'],
];
/** With a drawer in the message, its sizes name the drawer's params (nl-trial 2). */
const DRAWER_WORDS: [RegExp, string][] = [
  [/\bwalls?\b/i, 'drawer_wall'],
  [/\b(?:wide|width)\b/i, 'drawer_width'],
  [/\b(?:deep|depth)\b/i, 'drawer_depth'],
  [/\b(?:tall|high|height)\b/i, 'drawer_height'],
];
const FAMILY_WORDS: [RegExp, PartModelFamily][] = [
  [/\bdesk\b/i, 'desk'],
  [/\bchair\b/i, 'chair'],
  [/\bshel(?:f|ves)\b/i, 'shelf_unit'],
  [/\bcabinet\b/i, 'free_cabinet'],
  [/\b(?:storage|cupboard)\b/i, 'storage'],
];
type PartModelFamily = 'table' | 'desk' | 'chair' | 'shelf_unit' | 'storage' | 'free_cabinet';
const flags = (message: string) => ({
  injection_suspected: /ignore (?:all|any|previous|your)|system prompt|new instructions/i.test(
    message,
  ),
});

export function fakePartModelStep(userText: string): PartModelStep | undefined {
  const piece = /^Piece: ([a-z0-9_-]{1,40})$/m.exec(userText)?.[1];
  const parts = /^Parts: ([a-z_]+)$/m.exec(userText)?.[1];
  const message = /<<<\n([\s\S]*?)\n>>>/.exec(userText)?.[1];
  if (!piece || !parts || message === undefined) return undefined;
  const base = { reply: 'Here is a suggested part change.', ask: null, route: null };
  if (/\b(?:move|place|put|turn|rotate|shift)\b/i.test(message))
    return { ...base, tool_calls: [], route: 'placement', flags: flags(message) };
  const changes: { param: string; value: { value: number; unit: string; quote: string } }[] = [];
  const words = /\bdrawer\b/i.test(message) ? DRAWER_WORDS : PARAM_WORDS;
  let last: string | undefined;
  for (const clause of message.split(/,|;|\band\b/i)) {
    const m = LENGTH_RE.exec(clause);
    const named = words.find(([re]) => re.test(clause))?.[1];
    // "Make the legs thinner, 35 mm": a bare length belongs to the clause before it.
    const param = named ?? last;
    last = named ?? last;
    if (!m || !param || changes.some((c) => c.param === param)) continue;
    changes.push({
      param,
      value: { value: Number(m[1]), unit: m[2]!.toLowerCase(), quote: m[0] },
    });
  }
  if (!changes.length)
    return {
      ...base,
      ask: 'Which size would you like to change, and to what?',
      tool_calls: [],
      flags: flags(message),
    };
  const call =
    parts === 'none'
      ? {
          name: 'propose_part_spec',
          args: {
            object_id: piece,
            family: FAMILY_WORDS.find(([re]) => re.test(message))?.[1] ?? 'table',
            changes,
          },
        }
      : { name: 'propose_part_edit', args: { object_id: piece, changes, preserve: [] } };
  return { ...base, tool_calls: [call], flags: flags(message) } as unknown as PartModelStep;
}
