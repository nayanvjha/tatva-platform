import type { FurnitureSpecModelOutput } from '@tatva/contracts';

/**
 * AI3-09: the fake `furniture_spec` answer (local and test only). It reads the lines the API
 * writes (`Category: chair`, `Materials you may name: oak, teak-honey`, `Parts: frame, seat`) and
 * answers with fixed proposals per category, one size with no range rule (which code must drop)
 * and the first allowed material on the first part. It never claims a value came from the member,
 * so every member value in a test comes from the typed fields.
 */
const PROPOSALS: Record<string, FurnitureSpecModelOutput['values']> = {
  chair: [
    { parameter: 'seat_height', number: 450, text: null, from_member: false },
    { parameter: 'seat_depth', number: 420, text: null, from_member: false },
    { parameter: 'seat_width', number: 460, text: null, from_member: false },
    { parameter: 'back_angle', number: 100, text: null, from_member: false },
  ],
  sofa: [
    { parameter: 'seat_height', number: 430, text: null, from_member: false },
    { parameter: 'seat_depth', number: 550, text: null, from_member: false },
    { parameter: 'overall_depth', number: 900, text: null, from_member: false },
  ],
  dining_table: [{ parameter: 'table_height', number: 760, text: null, from_member: false }],
  bed: [{ parameter: 'mattress_top_height', number: 500, text: null, from_member: false }],
  wardrobe: [
    { parameter: 'overall_depth', number: 600, text: null, from_member: false },
    { parameter: 'shutter_width', number: 450, text: null, from_member: false },
  ],
};

const TITLES: Record<string, string> = {
  chair: 'Simple dining chair',
  sofa: 'Low lounge sofa',
  dining_table: 'Family dining table',
  bed: 'Calm platform bed',
  wardrobe: 'Hinged wardrobe',
};

const line = (text: string, label: string): string =>
  text.match(new RegExp(`^${label}:\\s*(.*)$`, 'mi'))?.[1]?.trim() ?? '';
const list = (s: string) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

export function fakeFurnitureSpec(userText: string): FurnitureSpecModelOutput {
  const category = line(userText, 'Category');
  const key = list(line(userText, 'Materials you may name'))[0];
  const part = list(line(userText, 'Parts'))[0];
  return {
    title: TITLES[category] ?? 'Furniture idea',
    values: PROPOSALS[category] ?? [],
    materials: key && part ? [{ part: part as never, key }] : [],
    flags: { injection_suspected: false },
  };
}
