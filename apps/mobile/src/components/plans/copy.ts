import type { PlanSource, PlanStatusStep } from '@tatva/contracts';

/**
 * BF-151 / DS-041 (D-BF-1510 to D-BF-1519, REVIEW): every word of the phone app's home plan
 * viewer and its "Ask about this plan" sheet. Mirrored in `design-sheets/copy.md`. No em dashes;
 * the word "AI" appears only inside the exact honesty labels (`HONESTY_LABELS`).
 */
export const PLAN_APP = {
  accountRow: 'Home plans (preview)',
  listTitle: 'Your home plans',
  viewOnly: 'View only on the phone',
  otherPlans: 'Plans not in a project',
  /** Followed by the web address when the app knows it (EXPO_PUBLIC_SITE_URL). */
  empty: 'Your home plans appear here. Make one on a laptop or tablet at',
  emptyNoSite: 'Your home plans appear here. Make one on a laptop or tablet.',
  loading: 'Opening your plan',
  listLoading: 'Loading your home plans',
  error: 'Your plan could not be opened. Try again.',
  listError: 'Your home plans could not be loaded. Try again.',
  tryAgain: 'Try again',
  offline: 'You are offline. Showing the last plan you opened.',
  offlineNoCache: 'You are offline. Connect to open this plan.',
  notAvailable: 'This plan is not available',
  notAvailableBody: 'It may have been deleted, or it is not shared with you.',
  newer: 'This plan was made with a newer version of Tatva. Update the app to view it.',
  tabs: {
    plan: 'Plan',
    rooms: 'Rooms',
    iso: '3D',
    checks: 'Checks',
    estimate: 'Estimate',
    spatial: 'Spatial',
  },
  fit: 'Fit',
  roomList: 'Room list',
  turnLeft: 'Turn left',
  turnRight: 'Turn right',
  tooLarge: "This home is too large for the phone's 3D view. The 2D plan shows everything.",
  isoEmpty: 'Nothing to show in 3D yet: the plan has no walls.',
  noRooms: 'This plan has no rooms yet.',
  roomOpen: 'Size not known yet: the room is not closed by walls',
  notKnown: 'Not known yet',
  openRoom: 'Open in room designer',
  notLinked: 'Not linked to a room design yet. Link it from the plan on a laptop or tablet.',
  checksEmpty: 'Nothing was checked: the plan has no walls or rooms yet.',
  checksNone: 'The checks flag nothing on this plan.',
  ask: 'Ask about this plan',
  askTitle: 'Ask about this plan',
  askLead: 'Ask what a room is, how big it is, why something is marked, or about Vastu.',
  composer: 'Type a question',
  send: 'Send',
  close: 'Close',
  you: 'You',
  tatva: 'Tatva',
  notUnderstood: 'I could not understand that. Try one of these:',
  changeOnLaptop: 'Changes can be made on a laptop or tablet for now.',
  whichRoom: 'More than one room fits. Name the room as the plan does, for example {example}.',
  noRoom: 'I could not find that room in this plan. Name a room from the plan.',
  level: 'Floor',
  /** EC-019 (EC-J-06): a home project's people and checklist. */
  people: 'People and checklist',
} as const;

/** Room provenance in the screen words of `06` section 6 (D-BF-1510's companion, D-BF-1514). */
export const PROVENANCE_WORDS: Readonly<Record<PlanSource, string>> = {
  user: 'You said',
  ai_estimate: "Tatva's guess, please check",
  extracted: 'Read from your drawing',
  calibrated: 'Read from your drawing',
  sensor: 'Measured on site',
  site_verified: 'Measured on site',
};

/** Weakest first: a room shows the weakest source of its walls (DS-041 item 7). */
export const PROVENANCE_ORDER: readonly PlanSource[] = [
  'ai_estimate',
  'extracted',
  'calibrated',
  'user',
  'sensor',
  'site_verified',
];

/**
 * The status ladder in homeowner words (D-BF-1513). The web's Advanced labels say "AI generated"
 * for the first step; the phone never shows "AI" outside an honesty label, and the layout rules
 * are not AI, so the first step reads "Made by Tatva".
 */
export const STEP_WORDS: Readonly<Record<PlanStatusStep, string>> = {
  ai_generated: 'Made by Tatva',
  user_edited: 'Changed by you',
  rule_checked: "Checked by Tatva's rules",
  geometry_validated: 'Shape checked',
  professionally_reviewed: 'Reviewed by a professional',
  site_verified: 'Checked on site',
  execution_approved: 'Approved for building',
};

/**
 * A copy of the web's honesty labels (`apps/web/src/components/plan-studio/honesty.ts`); the app
 * cannot import from the web app, so `plan-conversation.test.tsx` checks this copy against that
 * file word for word (BF-151 section 12).
 */
export const HONESTY_LABELS = Object.freeze({
  ruleReader: "Understood by Tatva's rule-based reader (not Tatva AI)",
  model: 'Suggested by Tatva AI. Check before applying',
  ruleTable: "From Tatva's rule table",
  modelExplained: "Explained by Tatva AI from Tatva's rule table",
  layout: "Made by Tatva's layout rules (not Tatva AI)",
} as const);

export type PhoneHonestyLabel = (typeof HONESTY_LABELS)['ruleReader' | 'ruleTable'];

export const fill = (s: string, vars: Record<string, string>): string =>
  s.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);
