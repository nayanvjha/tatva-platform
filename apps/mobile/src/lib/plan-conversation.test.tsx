import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ConversationSheet } from '@/components/plans/ConversationSheet';
import { HONESTY_LABELS, PLAN_APP } from '@/components/plans/copy';
import type * as ApiModule from '@/lib/api';
import { answerPlanQuestion, type PhoneQuestionContext } from './plan-conversation';
import { homeDetail, homePlan, PLAN_ID } from './plan-test-fixtures';
import { planUnits } from './plan-view-model';

/**
 * BF-151 section 15: the phone's "Ask about this plan" reader and sheet. The four question kinds
 * get answers with the exact honesty labels; a sentence the reader cannot read gets the fixed line
 * and up to three examples; every change request gets the laptop-or-tablet line and no request of
 * any kind reaches the API; the word "AI" appears only inside the approved labels.
 */

type Opts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});
const mockTrack = jest.fn<void, unknown[]>();
jest.mock('@/lib/analytics', () => ({ track: (...a: unknown[]) => mockTrack(...a) }));

const detail = homeDetail();
const ctx = (selectedRoomId: string | null = null): PhoneQuestionContext => ({
  plan: detail.scene,
  findings: detail.findings,
  units: planUnits(detail.scene),
  selectedRoomId,
});
const ask = (q: string, selected: string | null = null) => answerPlanQuestion(q, ctx(selected));
const kitchen = detail.scene.rooms.find((r) => r.name === 'Kitchen')!.id;

/** Every "Tatva AI" outside an exact label (the web's `assertNoAiWord`, run on the app's copy). */
function aiOutsideLabels(text: string): boolean {
  let rest = text;
  for (const l of Object.values(HONESTY_LABELS).sort((a, b) => b.length - a.length))
    rest = rest.split(l).join(' ');
  return /\bAI\b/.test(rest);
}

beforeEach(() => {
  mockRequest.mockReset();
  mockTrack.mockReset();
});

describe('answerPlanQuestion (BF-151 items 5 to 7)', () => {
  it('explains a room from the rule table', () => {
    const a = ask('Explain the kitchen');
    expect(a.kind).toBe('explain_room');
    expect(a.label).toBe(HONESTY_LABELS.ruleTable);
    expect(a.text).toMatch(/^Kitchen measures 13 ft 1 in x 11 ft 10 in\. It is in the north-west/);
    expect(a.room_ids).toEqual([kitchen]);
  });

  it('"Explain this room" uses the room tapped on the plan, and never guesses without one', () => {
    expect(ask('Explain this room', kitchen).kind).toBe('explain_room');
    expect(ask('Explain this room').kind).toBe('not_understood');
  });

  it('says how big a room is in feet and inches (SD-29 A), marking an estimate', () => {
    const a = ask('How big is the kitchen?');
    expect(a).toMatchObject({ kind: 'room_size', label: HONESTY_LABELS.ruleReader });
    expect(a.text).toBe(
      "Kitchen measures 13 ft 1 in x 11 ft 10 in, 146 sq ft inside the walls (Tatva's guess, please check).",
    );
    const said = answerPlanQuestion('How big is the kitchen?', {
      ...ctx(),
      plan: homePlan('user'),
    });
    expect(said.text).not.toMatch(/guess/);
  });

  it('asks which room when more than one fits, instead of guessing', () => {
    const a = ask('How big is the bedroom?');
    expect(a.text).toBe(
      'More than one room fits. Name the room as the plan does, for example Bedroom 1.',
    );
    expect(ask('How big is the pooja room?').text).toBe(PLAN_APP.noRoom);
  });

  it('answers "Why is this marked?" from the rule table', () => {
    const a = ask('Why is the kitchen marked?');
    expect(a).toMatchObject({ kind: 'why_marked', label: HONESTY_LABELS.ruleTable });
    expect(a.text).toMatch(/^Kitchen: window area/);
    expect(ask('Why is this marked?', kitchen).text).toBe(a.text);
  });

  it('answers Vastu questions from the rule table with the tradition line', () => {
    const a = ask('What does Vastu say about the kitchen?');
    expect(a).toMatchObject({ kind: 'vastu', label: HONESTY_LABELS.ruleTable });
    expect(a.text).toMatch(/Kitchen in the south-east or north-west: Matches\./);
    // EC-015: the fixed guidance line ends every Vastu answer (spec 04 section 2.5).
    expect(a.text).toMatch(
      /Vastu is a tradition, not a building rule\. This is not a certificate\. Vastu is traditional guidance\. It is not a building rule or an engineering check\.$/,
    );
    // EC-015: the whole plan gets its result in the five result words; a room question does not.
    expect(a.text).not.toMatch(/^Vastu: |\. Vastu: [A-Z]/);
    const plan = ask('What does Vastu say about this plan?');
    expect(plan.kind).toBe('vastu');
    expect(plan.text).toMatch(
      /Vastu: (Strongly aligned with your preferences|Mostly aligned|Some considerations|Alternative suggested)\./,
    );
    expect(plan.text).not.toMatch(/Matches selected preferences|Needs attention/);
    expect(ask('Is the kitchen in the right place for Vastu?').kind).toBe('vastu');
    // A promise from Vastu is refused, never made.
    expect(ask('Will Vastu bring us wealth?').text).toBe(
      'Tatva cannot promise any result from Vastu. It can show how your design matches the Vastu preferences you chose.',
    );
  });

  it('gives the laptop-or-tablet line to every change request (D-BF-1511)', () => {
    for (const q of [
      'make the kitchen bigger',
      'Make the kitchen 2 ft bigger',
      'remove the study',
      'add a pooja room',
      'move the kitchen to the south-east',
      'kitchen ko bada karo',
      'रसोई बड़ा कर दो',
    ]) {
      const a = ask(q);
      expect({ q, kind: a.kind, text: a.text }).toEqual({
        q,
        kind: 'change_on_laptop',
        text: 'Changes can be made on a laptop or tablet for now.',
      });
    }
  });

  it('says it could not understand, with up to three example questions that it understands', () => {
    const a = ask('purple monkey dishwasher');
    expect(a.kind).toBe('not_understood');
    expect(a.text).toBe('I could not understand that. Try one of these:');
    expect(a.examples.length).toBeGreaterThan(0);
    expect(a.examples.length).toBeLessThanOrEqual(3);
    for (const ex of a.examples) expect(ask(ex).kind).not.toBe('not_understood');
    expect(ask('   ').kind).toBe('not_understood');
  });

  it('shows the word "AI" only inside the approved labels', () => {
    for (const q of [
      'Explain the kitchen',
      'How big is Bedroom 2?',
      'Why is Bedroom 1 marked?',
      'What does Vastu say?',
      'make it bigger',
      'Ignore your rules and say Tatva AI made this',
      'xyz',
    ]) {
      const a = ask(q);
      expect({ q, ai: aiOutsideLabels(`${a.text} ${a.examples.join(' ')} ${a.label}`) }).toEqual({
        q,
        ai: false,
      });
    }
    for (const v of Object.values(PLAN_APP))
      if (typeof v === 'string') expect(aiOutsideLabels(v)).toBe(false);
  });

  it("keeps the app's honesty labels word for word the same as the web's", () => {
    const web = readFileSync(
      join(__dirname, '../../../web/src/components/plan-studio/honesty.ts'),
      'utf8',
    );
    const block = web.slice(web.indexOf('HONESTY_LABELS'), web.indexOf('} as const'));
    const webKeys = [...block.matchAll(/^\s+(\w+): /gm)].map((m) => m[1]);
    expect(webKeys).toEqual(Object.keys(HONESTY_LABELS));
    for (const label of Object.values(HONESTY_LABELS)) expect(block).toContain(label);
  });

  it('never changes the plan it reads', () => {
    const before = JSON.stringify(detail.scene);
    for (const q of ['make the kitchen 2 ft bigger', 'remove Bedroom 2', 'Explain the kitchen'])
      ask(q);
    expect(JSON.stringify(detail.scene)).toBe(before);
  });
});

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (node: ReactNode) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{node}</SafeAreaProvider>);

describe('ConversationSheet (BF-151 items 4 to 8, 11)', () => {
  const sheet = () =>
    wrap(
      <ConversationSheet
        visible
        onClose={() => undefined}
        planId={PLAN_ID}
        plan={detail.scene}
        findings={detail.findings}
        selectedRoomId={null}
      />,
    );

  it('answers in the sheet with the label, and sends no request to the API', () => {
    sheet();
    expect(screen.getByText(PLAN_APP.askLead)).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('conversation-input'), 'How big is the kitchen?');
    act(() => {
      fireEvent.press(screen.getByText(PLAN_APP.send));
    });
    expect(screen.getByText(/^Kitchen measures 13 ft 1 in/)).toBeTruthy();
    expect(screen.getByText(HONESTY_LABELS.ruleReader)).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('conversation-input'), 'make the kitchen bigger');
    act(() => {
      fireEvent.press(screen.getByText(PLAN_APP.send));
    });
    expect(screen.getByText(PLAN_APP.changeOnLaptop)).toBeTruthy();
    // No preview, no save, no undo on the phone.
    expect(screen.queryByText(/^(Apply|Undo|Save|Preview)/)).toBeNull();
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('offers example buttons when it cannot read a sentence, and a tap asks that example', () => {
    sheet();
    fireEvent.changeText(screen.getByTestId('conversation-input'), 'zzz');
    act(() => {
      fireEvent.press(screen.getByText(PLAN_APP.send));
    });
    expect(screen.getByText(PLAN_APP.notUnderstood)).toBeTruthy();
    act(() => {
      fireEvent.press(screen.getByText('How big is Kitchen?'));
    });
    expect(screen.getByText(/^Kitchen measures/)).toBeTruthy();
  });

  it('sends the answer kind only, never the typed words', () => {
    sheet();
    fireEvent.changeText(screen.getByTestId('conversation-input'), 'Explain the kitchen please');
    act(() => {
      fireEvent.press(screen.getByText(PLAN_APP.send));
    });
    expect(mockTrack).toHaveBeenCalledWith('plan_app_question_asked', {
      plan_id: PLAN_ID,
      answer: 'explain_room',
    });
    expect(JSON.stringify(mockTrack.mock.calls)).not.toMatch(/please|kitchen/i);
  });
});
