/**
 * ARD 12: the stand-in eval run the console's blind review is tested against (TEST FIXTURE: no
 * real run, no real provider output). The list is a server read (stub-api.ts READS); the pairs,
 * ratings and summary are browser calls the spec answers with page.route. Provider names appear
 * only in the revealed summary.
 */
export const EVAL_RUN_ID = '00000000-0000-4000-8000-000000000121';

export const EVAL_RUN_LIST = {
  data: [
    {
      id: EVAL_RUN_ID,
      capability: 'room_redesign',
      set_version: 'room-image/v1',
      created_at: '2026-11-25T06:00:00.000Z',
      case_count: 2,
      pair_count: 2,
      rated_by_me: 0,
      real: false,
    },
  ],
};

const IMG = 'http://127.0.0.1:4100/img';

export function evalPair(position: number) {
  return {
    state: 'pair' as const,
    pair: {
      eval_run_id: EVAL_RUN_ID,
      case_id: `syn-case-${position}`,
      pair_key: `syn-case-${position}:a${position}|b${position}`,
      position,
      total: 2,
      brief: position === 1 ? 'Warm and calm living room.' : 'Light oak floor in the bedroom.',
      preservation: 'strict' as const,
      kind: 'redesign' as const,
      input_url: `${IMG}/eval-input-${position}.png`,
      left: { ref: `a${position}`, url: `${IMG}/eval-left-${position}.png` },
      right: { ref: `b${position}`, url: `${IMG}/eval-right-${position}.png` },
      expires_in_s: 300,
    },
  };
}

/** Stub provider names: they must never be on the page before the summary reveals them. */
export const EVAL_PROVIDERS = ['gemini', 'openai-image'] as const;

export const EVAL_SUMMARY_REVEALED = {
  state: 'revealed' as const,
  raters: 1,
  ratings: 2,
  candidates: [
    {
      provider: 'gemini',
      model_id: 'stub-image-a',
      wins: 1,
      losses: 1,
      ties: 0,
      both_bad: 0,
      win_rate: 0.5,
    },
    {
      provider: 'openai-image',
      model_id: 'stub-image-b',
      wins: 1,
      losses: 1,
      ties: 0,
      both_bad: 0,
      win_rate: 0.5,
    },
  ],
};
