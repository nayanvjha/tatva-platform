import { fireEvent, screen, within } from '@testing-library/react-native';
import type { Estimate, EstimateDraftBody, Project } from '@tatva/contracts';
import { router } from 'expo-router';
import { StyleSheet } from 'react-native';
import type * as ApiModule from '@/lib/api';
import { ApiError } from '@/lib/api';
import { EstimateEditorScreen } from './EstimateEditorScreen';
import {
  CONV,
  DESIGN,
  LATER,
  PID,
  QUOTE,
  V1_LINES,
  estimate,
  numbered,
  project,
  summaryOf,
} from './fixtures';
import { flush, isDisabled, wait, wrap } from './testing';

/** PR1.3 PR-11 Estimate editor (professional): every frame on the sheet, and the 360 fit. */

// The autosave waits on a real 800 ms debounce; a loaded machine needs more than the 20 s default.
jest.setTimeout(60_000);

type Opts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
}));

let p: Project;
let draft: Estimate;
let quotes: unknown[];
let send: () => Promise<unknown>;
let put: (body: EstimateDraftBody) => Promise<unknown>;

const echo = (body: EstimateDraftBody, version = draft.version) =>
  estimate({
    version,
    status: 'draft',
    sent_at: null,
    lines: numbered(
      body.lines.map((l, i) => ({
        ...l,
        line_key: l.line_key ?? `00000000-0000-4000-8000-0000000007${String(i).padStart(2, '0')}`,
      })),
    ),
    payment_terms: body.payment_terms,
    gst_mode: body.gst_mode,
    gst_rate_percent: body.gst_rate_percent,
  });

const quotation = {
  id: QUOTE,
  conversation_id: CONV,
  tool: 'quotation',
  title: 'Kitchen and TV wall',
  version: 2,
  sent_at: '2026-11-05T06:00:00.000Z',
  body: {
    groups: [
      {
        name: 'Kitchen',
        lines: [
          {
            description: 'Base units',
            unit: 'running_ft',
            qty: 12,
            rate_paise: 240_000,
            to_be_confirmed: false,
          },
          { description: 'Chimney', unit: 'nos', qty: 1, rate_paise: null, to_be_confirmed: true },
        ],
      },
    ],
  },
};

beforeEach(() => {
  jest.clearAllMocks();
  draft = estimate({
    status: 'draft',
    sent_at: null,
    lines: [],
    payment_terms: '',
    gst_mode: null,
    gst_rate_percent: null,
  });
  p = project({
    my_side: 'professional',
    professional_name: null,
    needs_me: ['send_estimate'],
    current_estimate: summaryOf(draft),
  });
  quotes = [];
  send = () => Promise.resolve({ ...draft, status: 'sent' });
  put = (body) => Promise.resolve(echo(body));
  mockRequest.mockImplementation((path, opts) => {
    const body = opts?.body as EstimateDraftBody;
    if (path === `/projects/${PID}`) return Promise.resolve(p);
    if (path === `/projects/${PID}/estimates`) return Promise.resolve({ data: [summaryOf(draft)] });
    if (path.startsWith(`/projects/${PID}/estimates/`) && /\d+$/.test(path) && !opts?.method)
      return Promise.resolve(draft);
    if (path === `/projects/${PID}/estimates/draft`) return put(body);
    if (path === `/projects/${PID}/estimates/draft/send`) return send();
    if (path === `/projects/${PID}/estimates/draft/fill-from-design`)
      return Promise.resolve(
        echo({
          ...draft,
          lines: [
            ...draft.lines,
            {
              room: 'Living room',
              kind: 'item',
              label: 'TV unit',
              quantity: 1,
              unit: 'nos',
              rate_paise: 0,
              spec: { width_mm: 2400, depth_mm: 400, height_mm: 450 },
              source: null,
            },
          ],
        }),
      );
    if (path === `/projects/${PID}/estimates/draft/fill-from-plan`)
      return Promise.resolve({
        estimate: echo({
          ...draft,
          lines: [
            ...draft.lines,
            {
              room: 'Living',
              kind: 'item',
              label: 'Floor finish area',
              quantity: 11.36,
              unit: 'sq_m',
              rate_paise: 0,
              spec: null,
              source: {
                kind: 'plan',
                plan_id: DESIGN,
                plan_version: 7,
                boq_line_id: 'r1:flooring',
                caution: false,
                rate_card_id: null,
                band: null,
              },
            },
          ],
        }),
        plan_id: DESIGN,
        plan_version: 7,
        added: 1,
        skipped: [],
      });
    if (path === `/projects/${PID}/estimates/draft/fill-from-quotation`)
      return Promise.resolve(
        echo({
          ...draft,
          lines: [
            {
              room: 'Kitchen',
              kind: 'item',
              label: 'Base units',
              quantity: 12,
              unit: 'running_ft',
              rate_paise: 240_000,
              spec: null,
              source: null,
            },
            {
              room: 'Kitchen',
              kind: 'item',
              label: 'Chimney',
              quantity: 1,
              unit: 'nos',
              rate_paise: 0,
              spec: { note: 'To be confirmed' },
              source: null,
            },
          ],
        }),
      );
    if (path === `/conversations/${CONV}/pro-documents`) return Promise.resolve({ data: quotes });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});

const show = async (width = 390) => {
  wrap(<EstimateEditorScreen id={PID} />, width);
  await flush();
};

const withLines = () => {
  draft = estimate({ status: 'draft', sent_at: null });
  p = { ...p, current_estimate: summaryOf(draft) };
};

describe('PR-11 estimate editor', () => {
  it('Empty draft: the first-line empty state, Add line, Send disabled with the reason', async () => {
    await show();
    expect(screen.getByText('Add the first line')).toBeTruthy();
    expect(screen.getByText('Version 1, not sent')).toBeTruthy();
    expect(screen.getByText('Add at least one priced line to send')).toBeTruthy();
    expect(isDisabled(screen.getByTestId('send'))).toBe(true);
    expect(screen.queryByTestId('fill-quotation')).toBeNull();
  });

  it('Fill from design is disabled with the reason until the homeowner links one', async () => {
    await show();
    expect(isDisabled(screen.getByTestId('fill-design'))).toBe(true);
    expect(screen.getByText('Priya has not linked a design yet.')).toBeTruthy();
  });

  it('Lines by room: totals recompute on the phone, the draft saves itself', async () => {
    withLines();
    await show();
    expect(screen.getByText('Kitchen')).toBeTruthy();
    expect(screen.getByText('Living room')).toBeTruthy();
    expect(within(screen.getByTestId('totals')).getByText('₹1,26,378')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('terms-field'), '50% at start, 50% at handover.');
    await wait(900);
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(
      `/projects/${PID}/estimates/draft`,
      expect.objectContaining({
        method: 'PUT',
        body: expect.objectContaining({
          payment_terms: '50% at start, 50% at handover.',
        }) as unknown,
      }),
    );
    expect(screen.getByText(/^Saved /)).toBeTruthy();
  });

  it('Add line: quantity with two decimals, the unit, the rate in rupees stored as paise', async () => {
    await show();
    fireEvent.press(screen.getByTestId('add-line'));
    const sheet = screen.getByTestId('line-sheet');
    fireEvent.changeText(within(sheet).getByTestId('line-label'), 'Tall unit with pull-out larder');
    fireEvent.changeText(within(sheet).getByTestId('line-qty'), '1.5');
    fireEvent.changeText(within(sheet).getByTestId('line-rate'), '22,000');
    expect(within(sheet).getByText('Amount ₹33,000')).toBeTruthy();
    fireEvent.changeText(within(sheet).getByTestId('line-size'), '600 x 560 x 2100');
    fireEvent.press(screen.getByTestId('line-save'));
    await flush();
    expect(screen.getByText('Tall unit with pull-out larder')).toBeTruthy();
    expect(screen.getByText('1.5 nos at ₹22,000')).toBeTruthy();
    await wait(900);
    const call = mockRequest.mock.calls.find((c) => c[0] === `/projects/${PID}/estimates/draft`);
    expect((call![1]!.body as EstimateDraftBody).lines[0]).toMatchObject({
      quantity: 1.5,
      rate_paise: 2_200_000,
      spec: { width_mm: 600, depth_mm: 560, height_mm: 2100 },
    });
  });

  it('Add line: a quantity with three decimals is refused', async () => {
    await show();
    fireEvent.press(screen.getByTestId('add-line'));
    fireEvent.changeText(screen.getByTestId('line-label'), 'Skirting');
    fireEvent.changeText(screen.getByTestId('line-qty'), '1.255');
    fireEvent.press(screen.getByTestId('line-save'));
    expect(screen.getByText('Enter a quantity above 0, up to two decimals.')).toBeTruthy();
  });

  it('Fill from design: appends unpriced lines from the linked version', async () => {
    p = { ...p, design: { design_project_id: DESIGN, version: 3 } };
    await show();
    fireEvent.press(screen.getByTestId('fill-design'));
    expect(
      screen.getByText(
        'Priya linked a design, version 3. Each object in it will be added as a line with its sizes and materials. You add the rates.',
      ),
    ).toBeTruthy();
    fireEvent.press(screen.getByTestId('fill-design-go'));
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(
      `/projects/${PID}/estimates/draft/fill-from-design`,
      expect.objectContaining({ method: 'POST' }),
    );
    expect(screen.getByText('TV unit')).toBeTruthy();
    expect(screen.getByText('No rate')).toBeTruthy();
  });

  it('Fill from plan (W3.06): adds the plan lines with their quantity, marked From plan', async () => {
    await show();
    fireEvent.press(screen.getByTestId('fill-plan'));
    fireEvent.press(screen.getByTestId('fill-plan-go'));
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(
      `/projects/${PID}/estimates/draft/fill-from-plan`,
      expect.objectContaining({ method: 'POST' }),
    );
    expect(screen.getByText('Floor finish area')).toBeTruthy();
    fireEvent.press(screen.getByText('Floor finish area'));
    expect(screen.getByTestId('line-from-plan')).toBeTruthy();
    expect(screen.getByText('From plan v7')).toBeTruthy();
  });

  it('Fill from quotation: shown only with a sent quotation; to-be-confirmed lines arrive with no rate', async () => {
    quotes = [quotation, { ...quotation, id: 'unsent', sent_at: null }];
    await show();
    fireEvent.press(screen.getByTestId('fill-quotation'));
    expect(screen.getByText('Kitchen and TV wall, version 2')).toBeTruthy();
    expect(screen.getByText('Sent 5 Nov. 2 lines, 1 to be confirmed')).toBeTruthy();
    fireEvent.press(screen.getByTestId('fill-quotation-go'));
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(
      `/projects/${PID}/estimates/draft/fill-from-quotation`,
      expect.objectContaining({ body: { document_id: QUOTE } }),
    );
    expect(screen.getByText('Chimney')).toBeTruthy();
    expect(screen.getByText('To be confirmed')).toBeTruthy();
  });

  it('Unpriced line: Send names it and marks the row', async () => {
    draft = estimate({
      status: 'draft',
      sent_at: null,
      lines: numbered([{ ...V1_LINES[3]!, label: 'TV unit', rate_paise: 0 }, V1_LINES[4]!]),
    });
    p = { ...p, current_estimate: summaryOf(draft) };
    await show();
    expect(screen.getByText('1 line has no rate')).toBeTruthy();
    fireEvent.press(screen.getByTestId('send'));
    expect(screen.getByText('Add a rate to send: TV unit')).toBeTruthy();
    expect(screen.getByText('Add a rate to send')).toBeTruthy();
    expect(screen.queryByTestId('send-sheet')).toBeNull();
  });

  it('Send, version 1: one confirm, then the estimate is sent and the project opens', async () => {
    withLines();
    await show();
    fireEvent.press(screen.getByTestId('send'));
    expect(screen.getByText('Send estimate to Priya?')).toBeTruthy();
    expect(
      screen.getByText(
        'Priya will see version 1 with a total of ₹1,26,378. Once sent, this version cannot be edited. Changes later make version 2.',
      ),
    ).toBeTruthy();
    fireEvent.press(screen.getByTestId('send-confirm'));
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(
      `/projects/${PID}/estimates/draft/send`,
      expect.objectContaining({ body: {} }),
    );
    expect(router.replace).toHaveBeenCalledWith(`/record/${PID}`);
  });

  it('Send a change: version 2 starts from the agreed lines and needs a reason', async () => {
    const v1 = estimate({ status: 'accepted', decided_at: LATER });
    draft = v1;
    p = project({
      my_side: 'professional',
      status: 'active',
      needs_me: [],
      accepted_estimate_version: 1,
      accepted_at: LATER,
      current_estimate: summaryOf(v1),
    });
    put = (body) => Promise.resolve(echo(body, 2));
    await show();
    expect(screen.getByText('Version 2, not sent. Agreed: version 1')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Send changes' }));
    expect(screen.getByText('Send changes to Priya?')).toBeTruthy();
    fireEvent.press(screen.getByTestId('send-confirm'));
    expect(screen.getByText('Write at least 5 characters.')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('send-reason'), 'Client asked for a tall unit.');
    fireEvent.press(screen.getByTestId('send-confirm'));
    await flush();
    // The draft is made first (with the agreed lines and their keys), then sent with the reason.
    const putCall = mockRequest.mock.calls.find((c) => c[0] === `/projects/${PID}/estimates/draft`);
    expect((putCall![1]!.body as EstimateDraftBody).lines[0]!.line_key).toBe(V1_LINES[0]!.line_key);
    expect(mockRequest).toHaveBeenCalledWith(
      `/projects/${PID}/estimates/draft/send`,
      expect.objectContaining({ body: { change_reason: 'Client asked for a tall unit.' } }),
    );
  });

  it('Terms blocked: BLOCKED_TEXT on save sits under the payment terms', async () => {
    withLines();
    put = () => Promise.reject(new ApiError('BLOCKED_TEXT', 422, 'r'));
    await show();
    fireEvent.changeText(screen.getByTestId('terms-field'), 'Pay 40% advance, call 9876543210');
    await wait(900);
    await flush();
    expect(
      screen.getByText(
        'Remove links, phone numbers and payment IDs. Agree how to pay directly with Priya.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Fix the payment terms to send')).toBeTruthy();
    expect(isDisabled(screen.getByTestId('send'))).toBe(true);
  });

  it('360 fit: amounts never wrap, labels may, the fill buttons share the row', async () => {
    withLines();
    quotes = [quotation];
    await show(360);
    for (const amount of screen.getAllByTestId('line-amount'))
      expect(amount.props.numberOfLines).toBe(1);
    const tools: unknown = StyleSheet.flatten(
      screen.getByTestId('fill-tools').props.style as object,
    );
    expect(tools).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
    expect(screen.getByTestId('fill-quotation')).toBeTruthy();
  });
});
