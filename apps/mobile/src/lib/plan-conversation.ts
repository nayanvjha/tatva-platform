import type { PlanFinding, PlanScene } from '@tatva/contracts';
import { ROOM_SYNONYMS } from '@tatva/core';
import {
  analysePlan,
  areaText,
  EDIT_COPY,
  EDIT_TEXT_MAX,
  editWords,
  explainFinding,
  explainRoom,
  findingForWhyQuestion,
  isVastuOutcomeQuestion,
  isWhyQuestion,
  readEdit,
  refusalFor,
  roomSize,
  type SimpleUnits,
  VASTU_NO_DIRECTION_TEXT,
  VASTU_VIEW_COPY,
  vastuSectionView,
} from '@tatva/design';
import { fill, HONESTY_LABELS, PLAN_APP, type PhoneHonestyLabel } from '@/components/plans/copy';
import { roomProvenance } from './plan-view-model';

/**
 * BF-151 (D-BF-1511, D-BF-1516, REVIEW): the phone's "Ask about this plan" reader. Pure and
 * synchronous: it runs Tatva's rule-based readers from `@tatva/design` on the plan in memory, in
 * the app, with no network call and no model. It answers four kinds of question (explain a room,
 * how big a room is, why something is marked, Vastu from the rule table) and never changes the
 * plan: a change request gets the laptop-or-tablet line and nothing else (section 7 item 7). The
 * proposal pipeline is never called here.
 *
 * It never guesses: a room it cannot find, or more than one room that fits, is said plainly; a
 * sentence it cannot read gets "I could not understand that" with up to three examples.
 */

export type PhoneAnswerKind =
  | 'explain_room'
  | 'room_size'
  | 'why_marked'
  | 'vastu'
  | 'change_on_laptop'
  | 'refusal'
  | 'other_answer'
  | 'not_understood';

export interface PhoneAnswer {
  kind: PhoneAnswerKind;
  /** What Tatva says (for `not_understood`, the fixed line; the examples follow as buttons). */
  text: string;
  /** Who answered: an exact honesty label, never reworded. */
  label: PhoneHonestyLabel;
  /** Up to three example questions (`not_understood` only). */
  examples: string[];
  /** Rooms the answer is about (for highlighting on the plan). */
  room_ids: string[];
}

export interface PhoneQuestionContext {
  plan: PlanScene;
  /** The findings the server sent with the plan (`PlanDetail.findings`). */
  findings: readonly PlanFinding[];
  units: SimpleUnits;
  /** The room tapped on the plan or in the room list ("this room"). */
  selectedRoomId?: string | null;
}

const READER = HONESTY_LABELS.ruleReader;
const TABLE = HONESTY_LABELS.ruleTable;

/** Words that ask for a change. Read on `editWords` (Hindi read as its Hinglish forms). */
const CHANGE_RE =
  /\b(?:make|move|add|remove|delete|change|resize|enlarge|shrink|widen|narrow|swap|shift|put|rotate|increase|reduce|extend|expand|split|merge|join|improve|fix|bigger|smaller|larger|wider|narrower|longer|shorter|karo|kar do|hata do|hatao|badlo|badal do|add karo)\b/;
const SIZE_RE =
  /\b(?:how (?:big|large|wide|long|small)|what size|size of|area of|dimensions?|measure(?:ment)?s?|kitna bada|kitni badi|kitna|sq ?ft|square (?:feet|metres|meters))\b/;
const EXPLAIN_RE =
  /\b(?:explain|tell me about|describe|what is|what's|about|batao|samjhao|kya hai)\b/;
const VASTU_RE = /\b(?:vastu|vaastu)\b|वास्तु/i;
const THIS_RE = /\b(?:this|it|that|is room|yeh|ye)\b/;

const norm = (s: string) =>
  ` ${s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;

type RoomPick = { id: string } | { ambiguous: string[] } | null;

/** The room a sentence names: "this room" (the selected one), a room's own name, or its kind. */
export function roomInQuestion(
  text: string,
  plan: PlanScene,
  selectedRoomId?: string | null,
): RoomPick {
  const t = norm(editWords(text));
  const byName = [...plan.rooms]
    .sort((a, b) => b.name.length - a.name.length)
    .find((r) => {
      const n = norm(r.name);
      return n.trim() !== '' && t.includes(n);
    });
  if (byName) return { id: byName.id };
  // The longest kind phrase wins: "master bedroom" names the master bedroom, not every bedroom.
  const scored = plan.rooms
    .map((r) => ({
      r,
      len: Math.max(
        0,
        ...(ROOM_SYNONYMS[r.type] ?? []).filter((w) => t.includes(norm(w))).map((w) => w.length),
      ),
    }))
    .filter((x) => x.len > 0);
  const best = Math.max(0, ...scored.map((x) => x.len));
  const byKind = scored.filter((x) => x.len === best).map((x) => x.r);
  if (byKind.length === 1) return { id: byKind[0]!.id };
  if (byKind.length > 1) return { ambiguous: byKind.map((r) => r.name) };
  if (selectedRoomId && THIS_RE.test(t) && plan.rooms.some((r) => r.id === selectedRoomId))
    return { id: selectedRoomId };
  return null;
}

const answer = (
  kind: PhoneAnswerKind,
  text: string,
  label: PhoneHonestyLabel,
  room_ids: string[] = [],
): PhoneAnswer => ({ kind, text: text.slice(0, 2_000), label, examples: [], room_ids });

/** Up to three example questions made from this plan's own rooms. */
export function exampleQuestions(plan: PlanScene, findings: readonly PlanFinding[]): string[] {
  const marked = plan.rooms.find((r) => findings.some((f) => f.element_ids.includes(r.id)));
  const first =
    plan.rooms.find((r) => r.type === 'kitchen') ?? plan.rooms.find((r) => r.type !== 'other');
  if (!first) return ['What does Vastu say about this plan?'];
  const out = [`Explain ${first.name}`, `How big is ${first.name}?`];
  out.push(marked ? `Why is ${marked.name} marked?` : 'What does Vastu say about this plan?');
  return out;
}

const notUnderstood = (ctx: PhoneQuestionContext): PhoneAnswer => ({
  kind: 'not_understood',
  text: PLAN_APP.notUnderstood,
  label: READER,
  examples: exampleQuestions(ctx.plan, ctx.findings).slice(0, 3),
  room_ids: [],
});

function pickOrSay(pick: RoomPick, kind: PhoneAnswerKind): PhoneAnswer | string {
  if (pick && 'id' in pick) return pick.id;
  if (pick && 'ambiguous' in pick)
    return answer(kind, fill(PLAN_APP.whichRoom, { example: pick.ambiguous[0]! }), READER);
  return answer(kind, PLAN_APP.noRoom, READER);
}

function sizeAnswer(ctx: PhoneQuestionContext, roomId: string): PhoneAnswer {
  const room = ctx.plan.rooms.find((r) => r.id === roomId)!;
  const g = analysePlan(ctx.plan, room.level_id).rooms.find((r) => r.room.id === roomId);
  if (!g?.polygon)
    return answer('room_size', `${room.name}: ${PLAN_APP.roomOpen}.`, READER, [roomId]);
  const xs = g.polygon.map((p) => p.x);
  const ys = g.polygon.map((p) => p.y);
  const size = roomSize(
    Math.max(...xs) - Math.min(...xs),
    Math.max(...ys) - Math.min(...ys),
    ctx.units,
  );
  const guess =
    roomProvenance(ctx.plan, roomId) === 'ai_estimate' ? " (Tatva's guess, please check)" : '';
  return answer(
    'room_size',
    `${room.name} measures ${size}, ${areaText(g.net_area_mm2, ctx.units)} inside the walls${guess}.`,
    READER,
    [roomId],
  );
}

function vastuAnswer(ctx: PhoneQuestionContext, pick: RoomPick): PhoneAnswer {
  if (pick && 'ambiguous' in pick) return pickOrSay(pick, 'vastu') as PhoneAnswer;
  const view = vastuSectionView(ctx.plan);
  if (view.state !== 'ready') return answer('vastu', view.line ?? VASTU_VIEW_COPY.error, TABLE);
  const roomId = pick && 'id' in pick ? pick.id : null;
  const cards = roomId ? view.cards.filter((c) => c.element_ids.includes(roomId)) : view.cards;
  const lines: string[] = [];
  if (view.no_direction) lines.push(VASTU_NO_DIRECTION_TEXT);
  else if (view.assumed) lines.push(VASTU_VIEW_COPY.assumed_north);
  // EC-015: the plan's result in the five result words (spec 04 section 2.5).
  if (!roomId && !view.no_direction && view.label_words) lines.push(`Vastu: ${view.label_words}.`);
  for (const c of cards.slice(0, 3)) lines.push(`${c.title}: ${c.status_word}. ${c.found}`);
  if (!cards.length && !view.no_direction) {
    const name = roomId ? ctx.plan.rooms.find((r) => r.id === roomId)?.name : null;
    lines.push(
      name
        ? `Tatva's Vastu rules checked nothing on ${name}.`
        : "Tatva's Vastu rules checked nothing on this plan yet.",
    );
  }
  lines.push(VASTU_VIEW_COPY.disclaimer, VASTU_VIEW_COPY.guidance);
  return answer('vastu', lines.join(' '), TABLE, roomId ? [roomId] : []);
}

/** One question in, one answer out. Never throws; never changes `ctx.plan`. */
export function answerPlanQuestion(input: string, ctx: PhoneQuestionContext): PhoneAnswer {
  const text = input.slice(0, EDIT_TEXT_MAX).trim();
  if (!text) return notUnderstood(ctx);
  try {
    return read(text, ctx);
  } catch {
    return notUnderstood(ctx);
  }
}

function read(text: string, ctx: PhoneQuestionContext): PhoneAnswer {
  const t = editWords(text);
  if (isVastuOutcomeQuestion(text)) return answer('refusal', VASTU_VIEW_COPY.guarantee, TABLE);
  const refused = refusalFor(text);
  // An injection attempt is answered like any sentence the reader cannot read.
  if (refused)
    return refused.reason === 'injection'
      ? notUnderstood(ctx)
      : answer('refusal', refused.message, READER);

  if (isWhyQuestion(text)) {
    const pick = roomInQuestion(text, ctx.plan, ctx.selectedRoomId);
    if (pick && 'id' in pick) {
      const hit = ctx.findings.find((f) => f.element_ids.includes(pick.id));
      if (!hit) return answer('why_marked', EDIT_COPY.no_check, READER, [pick.id]);
      return answer('why_marked', explainFinding(hit, ctx.plan).text, TABLE, [pick.id]);
    }
    const why = findingForWhyQuestion(text, ctx.plan, ctx.findings);
    if (why?.finding)
      return answer(
        'why_marked',
        explainFinding(why.finding, ctx.plan).text,
        TABLE,
        why.finding.element_ids.slice(0, 20),
      );
    if (pick && 'ambiguous' in pick) return pickOrSay(pick, 'why_marked') as PhoneAnswer;
    return answer('why_marked', EDIT_COPY.no_check, READER);
  }

  if (CHANGE_RE.test(t)) return answer('change_on_laptop', PLAN_APP.changeOnLaptop, READER);

  if (VASTU_RE.test(text))
    return vastuAnswer(ctx, roomInQuestion(text, ctx.plan, ctx.selectedRoomId));

  if (SIZE_RE.test(t)) {
    const r = pickOrSay(roomInQuestion(text, ctx.plan, ctx.selectedRoomId), 'room_size');
    return typeof r === 'string' ? sizeAnswer(ctx, r) : r;
  }

  if (EXPLAIN_RE.test(t)) {
    const pick = roomInQuestion(text, ctx.plan, ctx.selectedRoomId);
    if (pick) {
      const r = pickOrSay(pick, 'explain_room');
      if (typeof r !== 'string') return r;
      const ex = explainRoom(ctx.plan, r, ctx.units, ctx.findings);
      if (ex) return answer('explain_room', ex.text, ex.label, [r]);
    }
  }

  // The engine's own edit reader, as the web runs it, for anything else. Its change results are
  // never applied here: they get the laptop-or-tablet line.
  const reading = readEdit(text, {
    plan: ctx.plan,
    findings: ctx.findings,
    units: ctx.units,
    selection: ctx.selectedRoomId ? [ctx.selectedRoomId] : [],
  });
  const res = reading.result;
  if (res.kind === 'commands' || (res.kind === 'question' && reading.pending))
    return answer('change_on_laptop', PLAN_APP.changeOnLaptop, READER);
  if (res.kind === 'answer')
    return answer('other_answer', res.text, res.sources.length ? TABLE : READER, reading.rooms);
  if (res.kind === 'refusal') return answer('refusal', res.message, READER);
  return notUnderstood(ctx);
}
