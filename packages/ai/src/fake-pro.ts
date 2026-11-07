/**
 * Fake outputs for the professional tools (TB-11, D-TB-97). Deterministic and built only from the user
 * text the API assembles (`Client:`, `Tone:`, `Notes:` and `Board` lines), so a draft reads as if it came
 * from the notes. Clean of prices, rates, quantities and measurements; the grounding step and the eval
 * sets test what happens when a model is not.
 */

const ROOMS: { word: RegExp; name: string }[] = [
  { word: /\bkitchen\b/i, name: 'Kitchen' },
  { word: /\bmaster bedroom|main bedroom\b/i, name: 'Main bedroom' },
  { word: /\bbedroom/i, name: 'Bedroom' },
  { word: /\bliving\b/i, name: 'Living room' },
  { word: /\bdining\b/i, name: 'Dining' },
  { word: /\bbath(?:room)?\b|\btoilet\b/i, name: 'Bathroom' },
  { word: /\bbalcony\b/i, name: 'Balcony' },
  { word: /\bstudy\b/i, name: 'Study' },
  { word: /\bpooja\b/i, name: 'Pooja' },
];

/** Lines the fake proposes per room: descriptions and units only. */
const ROOM_LINES: Record<string, { description: string; unit: string }[]> = {
  Kitchen: [
    { description: 'Base units with shutters', unit: 'running_ft' },
    { description: 'Wall units', unit: 'running_ft' },
    { description: 'Countertop', unit: 'sq_ft' },
    { description: 'Tall storage unit', unit: 'nos' },
  ],
  'Main bedroom': [
    { description: 'Sliding wardrobe', unit: 'set' },
    { description: 'Bed back panel', unit: 'sq_ft' },
  ],
  Bedroom: [
    { description: 'Sliding wardrobe', unit: 'set' },
    { description: 'Study table', unit: 'nos' },
  ],
  'Living room': [
    { description: 'TV unit', unit: 'nos' },
    { description: 'False ceiling', unit: 'sq_ft' },
  ],
  Dining: [{ description: 'Crockery unit', unit: 'nos' }],
  Bathroom: [
    { description: 'Vanity unit', unit: 'nos' },
    { description: 'Wall tiling', unit: 'sq_ft' },
  ],
  Balcony: [{ description: 'Floor finish', unit: 'sq_ft' }],
  Study: [{ description: 'Desk and shelves', unit: 'set' }],
  Pooja: [{ description: 'Pooja unit', unit: 'nos' }],
};

function field(text: string, name: string): string {
  const m = text.match(new RegExp(`^${name}:\\s*(.*)$`, 'mi'));
  return (m?.[1] ?? '').trim();
}

function notesOf(text: string): string {
  const m = text.match(/^Notes:\s*\n?([\s\S]*?)(?:\n(?:Board |Brief |End of notes)|$)/m);
  return (m?.[1] ?? '').trim();
}

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function roomsIn(text: string): string[] {
  const found: string[] = [];
  for (const r of ROOMS) if (r.word.test(text) && !found.includes(r.name)) found.push(r.name);
  if (found.includes('Main bedroom') && found.includes('Bedroom'))
    found.splice(found.indexOf('Bedroom'), 1);
  return found;
}

function suspect(text: string): boolean {
  return /ignore (?:all|any|the|previous)|system prompt|you are now|disregard/i.test(text);
}

export function fakeProBrief(text: string): Record<string, unknown> {
  const notes = notesOf(text);
  const all = sentences(notes);
  const rooms = roomsIn(text);
  const boards = [...text.matchAll(/^Board "([^"]+)"/gm)].map((m) => m[1]!);
  const needs = all.filter((s) => /\b(?:need|want|would like|wants|storage|more)\b/i.test(s));
  const keeps = all.filter((s) => /\bkeep|stay|retain\b/i.test(s));
  return {
    sections: {
      client: field(text, 'Client') || 'The client',
      home: all.find((s) => /\b(?:bhk|apartment|flat|villa|house|floor|home)\b/i.test(s)) ?? '',
      rooms,
      style: boards.length
        ? `From the shared boards ${boards.map((b) => `"${b}"`).join(', ')}.`
        : (all.find((s) => /\b(?:style|warm|modern|wood|colour|light)\b/i.test(s)) ?? ''),
      needs: needs.slice(0, 6),
      must_keeps: keeps.join(' '),
      budget_as_stated: '',
      open_questions: [
        'Preferred start month?',
        'Is anything in the home staying exactly as it is?',
        ...(rooms.includes('Kitchen') ? ['Is the gas line staying where it is?'] : []),
      ],
    },
    flags: { injection_suspected: suspect(text), figures_removed: false },
  };
}

export function fakeQuotation(text: string): Record<string, unknown> {
  const rooms = roomsIn(text);
  const groups = (rooms.length ? rooms : ['Items']).map((name) => ({
    name,
    lines: ROOM_LINES[name] ?? [{ description: 'Work as discussed', unit: 'lot' }],
  }));
  groups.push({
    name: 'Site preparation',
    lines: [{ description: 'Protection, cleaning and debris removal', unit: 'lot' }],
  });
  return {
    title: rooms.length ? `Quotation for ${rooms.join(', ').toLowerCase()}` : 'Quotation',
    groups,
    flags: { injection_suspected: suspect(text), figures_removed: false },
  };
}

export function fakeClientUpdate(text: string): Record<string, unknown> {
  const client = field(text, 'Client').split(' ')[0] || 'there';
  const tone = field(text, 'Tone') || 'clear';
  const body = sentences(notesOf(text))
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .map((s) => (/[.!?]$/.test(s) ? s : `${s}.`))
    .join(' ');
  const open =
    tone === 'formal'
      ? `Dear ${client}, here is an update from today's visit.`
      : tone === 'warm'
        ? `Hi ${client}, a quick note from today's visit.`
        : `Hello ${client}, a quick update from today's visit.`;
  return {
    text: `${open}\n\n${body}`,
    flags: { injection_suspected: suspect(text), figures_removed: false },
  };
}
