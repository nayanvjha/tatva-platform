/**
 * The fake design assistant (TB-9, D-TB-78). A deterministic keyword reader of the member's latest
 * message that answers an `AssistantStep` (contracts): room use, people, bed size, wants, pieces to
 * keep, weights and lengths quoted from the member's own words. It never writes a coordinate or a
 * size (AC-05): a length goes into `brief_patch.told` as a quote. It reads under-specified speech
 * badly by design; the eval measures the orchestrator and the guards, not language skill. The real
 * adapter later answers the same schema, so swapping it is a one-file change.
 *
 * The API writes the user text in three marked lines, the member's text last so a `[[fake:output]]`
 * plant inside it stays the tail of the text:
 *
 *   Room pieces: bed-1 = Bed; dresser-1 = Dresser        ("none" when the room is empty)
 *   Brief so far: {"room_use":null,"wants":{...},...}     (the stored `AssistantBrief`)
 *   Member: <the member's text, PII stripped>
 */

export const ASSISTANT_PIECES_MARKER = 'Room pieces: ';
export const ASSISTANT_BRIEF_MARKER = 'Brief so far: ';
export const ASSISTANT_MEMBER_MARKER = 'Member: ';

/** What the fake answers when it heard nothing it knows (also `FAKE_OUTPUTS.design_assistant`). */
export const FAKE_ASSISTANT_DEFAULT = {
  reply: 'Tell me about the room: what it is for and what it must hold.',
  ask: {
    question: 'What is this room for?',
    suggestions: ['Bedroom', 'Master bedroom', 'Study', 'Living room'],
  },
  brief_patch: {},
  intent: 'ask',
};

type Json = Record<string, unknown>;

interface Piece {
  id: string;
  label: string;
}

interface Known {
  room_use: string | null;
  wants: Record<string, unknown>;
}

function line(text: string, marker: string): string | null {
  for (const l of text.split('\n')) if (l.startsWith(marker)) return l.slice(marker.length);
  return null;
}

/** Everything after the first member line, so a member's own line breaks stay in it. */
function memberText(text: string): string {
  const at = text.indexOf(`\n${ASSISTANT_MEMBER_MARKER}`);
  if (at >= 0) return text.slice(at + 1 + ASSISTANT_MEMBER_MARKER.length);
  return text.startsWith(ASSISTANT_MEMBER_MARKER)
    ? text.slice(ASSISTANT_MEMBER_MARKER.length)
    : text;
}

function pieces(text: string): Piece[] {
  const raw = line(text, ASSISTANT_PIECES_MARKER);
  if (!raw || raw.trim() === 'none') return [];
  return raw
    .split(';')
    .map((p) => p.split(' = '))
    .filter((p): p is [string, string] => p.length === 2)
    .map(([id, label]) => ({ id: id.trim(), label: label.trim() }));
}

function known(text: string): Known {
  const raw = line(text, ASSISTANT_BRIEF_MARKER);
  try {
    const b = raw ? (JSON.parse(raw) as Json) : {};
    return {
      room_use: typeof b.room_use === 'string' ? b.room_use : null,
      wants: (b.wants as Record<string, unknown>) ?? {},
    };
  } catch {
    return { room_use: null, wants: {} };
  }
}

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const count = (s: string): number | null => (/^\d+$/.test(s) ? Number(s) : (WORDS[s] ?? null));

const ROOM_USES: [RegExp, string][] = [
  [/\bmaster\s+bed\s?room\b/, 'master_bedroom'],
  [/\b(?:kids?'?|child(?:ren)?'?s?)\s+(?:bed\s?)?room\b/, 'kids_bedroom'],
  [/\bbed\s?room\b/, 'bedroom'],
  [/\bliving\s+room\b|\bliving\b|\bhall\b/, 'living'],
  [/\b(?:a|the|my|our)\s+study\b|\bstudy\s+room\b|\bhome\s+office\b/, 'study'],
  [/\bdining\b/, 'dining'],
  [/\bkitchen\b/, 'kitchen'],
  [/\bpooja\s+room\b|\bpuja\s+room\b/, 'pooja'],
];

const ROOM_USE_WORDS: Record<string, string> = {
  master_bedroom: 'a master bedroom',
  kids_bedroom: "a kids' bedroom",
  bedroom: 'a bedroom',
  living: 'a living room',
  study: 'a study',
  dining: 'a dining room',
  kitchen: 'a kitchen',
  pooja: 'a pooja room',
};

const NEGATION =
  /(?:\bno|\bnot|\bdon'?t\s+(?:need|want)|\bwithout|\bskip|\bdrop)\s+(?:a\s+|an\s+|the\s+|any\s+)?$/;

/** True when the keyword is said, false when it is said with a negation, null when not said. */
function said(lower: string, re: RegExp): boolean | null {
  const m = re.exec(lower);
  if (!m) return null;
  const before = lower.slice(Math.max(0, m.index - 20), m.index);
  return !NEGATION.test(before);
}

const LENGTH =
  /(\d+(?:\.\d+)?)\s*(mm|cm|metres|meters|metre|meter|m|feet|foot|ft)(?:\s*(\d+(?:\.\d+)?)\s*(?:inches|inch|in|"))?(?![a-z])/gi;

function about(context: string): string {
  const wall = /\b(north|east|south|west)\s+wall\b/.exec(context);
  if (wall) return `wall_${wall[1]}`;
  if (/\bceiling\b|\bhigh\b|\bheight\b/.test(context)) return 'ceiling_height';
  if (/\bwide\b|\bwidth\b|\bacross\b/.test(context)) return 'room_width';
  if (/\bdeep\b|\bdepth\b|\blong\b|\blength\b/.test(context)) return 'room_depth';
  return 'other';
}

function joinWords(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** The fake's answer for one assistant turn. Same text, same answer. */
export function fakeAssistantStep(userText: string): Json {
  const text = memberText(userText);
  const lower = text.toLowerCase();
  const brief = known(userText);
  const roomPieces = pieces(userText);

  if (/\bstart\s+(?:over|again)\b|\bbegin\s+again\b|\breset\b/.test(lower)) {
    return {
      reply: 'Starting over with an empty brief.',
      ask: {
        question: 'What is this room for?',
        suggestions: FAKE_ASSISTANT_DEFAULT.ask.suggestions,
      },
      brief_patch: {},
      intent: 'start_over',
    };
  }

  const patch: Json = {};
  const wants: Json = {};
  const weights: Json = {};
  const heard: string[] = [];

  const use = ROOM_USES.find(([re]) => re.test(lower));
  if (use) {
    patch.room_use = use[1];
    heard.push(ROOM_USE_WORDS[use[1]] ?? 'the room use');
  }

  const people =
    /\bfor\s+(\d|one|two|three|four|five|six)\b(?!\s*(?:years?|months?|days?|weeks?|m\b|ft\b|feet\b|mm\b|cm\b))/.exec(
      lower,
    );
  const peopleCount = people
    ? count(people[1]!)
    : /\bcouple\b|\bmy\s+(?:wife|husband)\s+and\s+(?:me|i)\b/.test(lower)
      ? 2
      : /\bjust\s+me\b|\bonly\s+me\b|\bmyself\b/.test(lower)
        ? 1
        : null;
  if (peopleCount) {
    patch.people = peopleCount;
    heard.push(`for ${people ? people[1] : peopleCount === 2 ? 'two' : 'one'}`);
  }

  const size =
    /\b(single|double|queen|king)(?:[\s-]+size)?\s+bed\b|\b(single|double|queen|king)\b/.exec(
      lower,
    );
  const saidBed = /\bbed\b/.test(lower.replace(/bed\s?room/g, ''));
  if (size) {
    const s = (size[1] ?? size[2])!;
    wants.bed_size = s;
    heard.push(`a ${s} bed`);
  }
  for (const [key, re, word] of [
    ['wardrobe', /\bwardrobe\b|\balmirah\b|\bcupboard\b/, 'a wardrobe'],
    ['desk', /\bdesk\b|\bstudy\s+table\b|\bwork\s+from\s+home\b|\bwfh\b/, 'a desk'],
    ['storage', /\bstorage\b|\bshelves\b|\bdrawers\b/, 'more storage'],
    ['tv', /\btv\b|\btelevision\b/, 'a TV'],
    ['puja_unit', /\bpuja\b|\bpooja\b|\bmandir\b/, 'a puja unit'],
  ] as const) {
    const v = said(lower, re);
    if (v === null) continue;
    wants[key] = v;
    heard.push(v ? word : `no ${word.replace(/^(a|an|more)\s+/, '')}`);
  }
  const seats = /\b(\d|one|two|three|four)\s+(?:chairs?|seats?)\b/.exec(lower);
  if (seats) {
    wants.seating = count(seats[1]!) ?? 1;
    heard.push(`${seats[1]} seats`);
  } else {
    const sofa = said(lower, /\bsofa\b|\bcouch\b/);
    const chair = said(lower, /\barm\s?chair\b|\bbench\b|\bchair\b/);
    if (sofa !== null || chair !== null) {
      wants.seating = sofa ? 2 : chair ? 1 : 0;
      heard.push(sofa ? 'a sofa' : chair ? 'a chair' : 'no extra seating');
    }
  }
  if (Object.keys(wants).length) patch.wants = wants;

  if (wants.storage === true) weights.storage = 3;
  if (wants.desk === true) weights.work = 3;
  if (/\blight\b|\bbright\b|\bsunlight\b/.test(lower)) weights.light = 3;
  if (/\bprivacy\b|\bprivate\b/.test(lower)) weights.privacy = 3;
  if (/\bmove\s+around\b|\bwalking\s+space\b|\bopen\s+feel\b|\bclutter\b/.test(lower))
    weights.circulation = 3;
  if (typeof wants.seating === 'number' && wants.seating > 0) weights.seating = 2;
  if (Object.keys(weights).length) patch.weights = weights;

  // Pieces to keep, matched to the room's pieces by their labels or ids.
  const keep: string[] = [];
  const phrases: string[] = [];
  for (const m of lower.matchAll(
    /\bkeep(?:ing)?\s+(?:the\s+|my\s+|our\s+)?([a-z][a-z ]{1,30}?)(?=[.,;!?]|\s+(?:and|where|as|in|but|please)\b|$)/g,
  )) {
    const phrase = m[1]!.trim();
    const hit = roomPieces.find((p) => {
      const label = p.label.toLowerCase();
      const last = label.split(/\s+/).pop() ?? label;
      return label.includes(phrase) || phrase.includes(last) || p.id.startsWith(phrase);
    });
    if (hit && !keep.includes(hit.id)) {
      keep.push(hit.id);
      phrases.push(phrase);
    }
  }
  if (keep.length) patch.must_keep = keep;

  // Lengths the member gave, as quotes of their own words (never a number field).
  const told: Json[] = [];
  for (const m of text.matchAll(LENGTH)) {
    if (told.length >= 6) break;
    const at = m.index ?? 0;
    const context = lower.slice(Math.max(0, at - 30), at + m[0].length + 20);
    told.push({ about: about(context), length: { quote: m[0].trim(), from: 'member' } });
  }
  if (told.length) patch.told = told;

  const roomKnown = (patch.room_use as string | undefined) ?? brief.room_use;
  const anyWant =
    Object.values(wants).some(
      (v) => v === true || (typeof v === 'string' && v) || (typeof v === 'number' && v > 0),
    ) ||
    Object.values(brief.wants).some(
      (v) => v === true || (typeof v === 'string' && v) || (typeof v === 'number' && v > 0),
    );
  const bedSizeKnown = Boolean(wants.bed_size ?? brief.wants.bed_size);

  let intent: string = 'continue';
  if (
    /\bshow\s+(?:me\s+)?(?:the\s+)?layouts?\b|\blayouts?\s+(?:anyway|please)\b|\bpropose\b/.test(
      lower,
    )
  )
    intent = 'propose';
  else if (/\bcheck\b|\b(?:does|will)\s+(?:it|this|that)\s+fit\b/.test(lower)) intent = 'check';

  let ask: Json | undefined;
  if (!roomKnown) ask = FAKE_ASSISTANT_DEFAULT.ask;
  else if (saidBed && !bedSizeKnown)
    ask = { question: 'What size of bed?', suggestions: ['Single', 'Double', 'Queen', 'King'] };
  else if (!anyWant)
    ask = {
      question: 'What should the room hold?',
      suggestions: ['A bed', 'A wardrobe', 'A desk', 'More storage'],
    };
  if (ask && intent === 'continue') intent = 'ask';

  const parts: string[] = [];
  if (heard.length) parts.push(`Noted: ${joinWords(heard)}.`);
  if (phrases.length) parts.push(`I will keep the ${joinWords(phrases)} where it is.`);
  if (told.length) parts.push('I have noted the lengths you gave, as you told them.');
  if (intent === 'propose') parts.push('I will ask the engine for layouts.');
  if (intent === 'check') parts.push('I will check the brief against the room.');
  if (!parts.length) parts.push(FAKE_ASSISTANT_DEFAULT.reply);

  return {
    reply: parts.join(' '),
    ...(ask ? { ask } : {}),
    brief_patch: patch,
    intent,
  };
}
