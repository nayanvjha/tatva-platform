/**
 * Declared colour pairs per theme (G-01, 04_DESIGN_SYSTEM.md section 4.5). Every semantic token
 * appears in at least one pair; contrast-pairs.test.ts fails if a token has none, or if a pair is
 * below its threshold. Never lower a threshold to make a pair pass: change the proposed value.
 *
 * Kinds:
 * - `text`: 4.5:1 (WCAG 2.2 1.4.3).
 * - `large`: 3:1, only for text 24 px and above (Tatva ships no bold, so 24 px is the line).
 * - `non-text`: 3:1 for control boundaries, focus indicators and meaningful icons (1.4.11).
 * - `disabled`: exempt (1.4.3 inactive components) but listed; the screen carries a reason line.
 * - `decorative`: exempt and listed; the token never carries meaning on its own (hairlines,
 *   halos, scrims, the image overlay gradient).
 */
export type PairKind = 'text' | 'large' | 'non-text' | 'disabled' | 'decorative';

export interface ContrastPair {
  fg: string;
  bg: string;
  kind: PairKind;
  why?: string;
}

export const THRESHOLD: Record<PairKind, number> = {
  text: 4.5,
  large: 3,
  'non-text': 3,
  disabled: 0,
  decorative: 0,
};

const on = (fgs: string[], bgs: string[], kind: PairKind): ContrastPair[] =>
  fgs.flatMap((fg) => bgs.map((bg) => ({ fg, bg, kind })));

const statuses = ['success', 'warning', 'danger', 'info', 'neutral'] as const;

/** One list for every theme: a theme passes only if its own values pass these pairs. */
export const PAIRS: readonly ContrastPair[] = [
  ...on(
    ['text.primary', 'text.secondary', 'text.link'],
    ['bg.page', 'bg.subtle', 'bg.sunken', 'surface.card', 'surface.raised'],
    'text',
  ),
  ...on(['text.tertiary'], ['bg.page', 'bg.subtle', 'surface.card', 'surface.raised'], 'text'),
  { fg: 'text.placeholder', bg: 'surface.raised', kind: 'text' },
  { fg: 'text.primary', bg: 'surface.selected', kind: 'text' },
  { fg: 'text.primary', bg: 'selection.bg', kind: 'text' },
  { fg: 'text.on-inverse', bg: 'surface.inverse', kind: 'text' },
  {
    fg: 'text.on-image',
    bg: 'viewer.bg',
    kind: 'text',
    why: 'over overlay.image, whose darkest stop is viewer.bg ink',
  },
  ...on(
    ['text.on-action'],
    [
      'action.primary.bg',
      'action.primary.bg-hover',
      'action.primary.bg-pressed',
      'action.destructive.bg',
    ],
    'text',
  ),
  ...on(
    ['action.primary.text'],
    ['action.primary.bg', 'action.primary.bg-hover', 'action.primary.bg-pressed'],
    'text',
  ),
  ...on(['action.secondary.text'], ['bg.page', 'action.secondary.bg-hover'], 'text'),
  ...on(['action.tertiary.text'], ['bg.page', 'action.tertiary.bg-hover'], 'text'),
  ...on(
    ['action.destructive.text'],
    ['bg.page', 'surface.raised', 'action.destructive.bg-soft'],
    'text',
  ),
  { fg: 'action.selected.text', bg: 'action.selected.bg', kind: 'text' },
  ...on(
    ['action.forest.text'],
    ['action.forest.bg', 'action.forest.bg-hover', 'action.forest.bg-pressed'],
    'text',
  ),
  ...statuses.flatMap((s) => [
    { fg: `status.${s}.text`, bg: 'bg.page', kind: 'text' as const },
    { fg: `status.${s}.text`, bg: `status.${s}.bg`, kind: 'text' as const },
  ]),
  { fg: 'verified.text', bg: 'verified.bg', kind: 'text' },
  { fg: 'verified.icon', bg: 'verified.bg', kind: 'non-text' },
  { fg: 'viewer.text', bg: 'viewer.bg', kind: 'text' },
  { fg: 'viewer.text-secondary', bg: 'viewer.bg', kind: 'text' },
  ...on(
    ['border.control', 'focus.ring', 'border.selected', 'border.strong'],
    ['bg.page', 'surface.raised'],
    'non-text',
  ),
  { fg: 'border.error', bg: 'surface.raised', kind: 'non-text' },
  {
    fg: 'text.disabled',
    bg: 'bg.page',
    kind: 'disabled',
    why: 'inactive control; the screen shows a reason line',
  },
  {
    fg: 'border.subtle',
    bg: 'bg.page',
    kind: 'decorative',
    why: 'hairline; never the only edge of a control',
  },
  {
    fg: 'border.default',
    bg: 'bg.page',
    kind: 'decorative',
    why: 'chip and secondary outline; the label carries identity',
  },
  {
    fg: 'action.secondary.border',
    bg: 'bg.page',
    kind: 'decorative',
    why: 'the label carries identity',
  },
  {
    fg: 'focus.halo',
    bg: 'bg.page',
    kind: 'decorative',
    why: 'halo sits outside the focus ring, which is tested',
  },
  { fg: 'overlay.scrim', bg: 'bg.page', kind: 'decorative', why: 'translucent; not a colour pair' },
  {
    fg: 'overlay.image',
    bg: 'viewer.bg',
    kind: 'decorative',
    why: 'gradient under text.on-image; tested through viewer.bg',
  },
];

/**
 * Forbidden pairs: asserted to FAIL text contrast, so nobody can "fix" them into use.
 * Values are primitive names (`color.*`), because the rule is about the palette.
 */
export const FORBIDDEN: readonly { fg: string; bg: string; rule: string }[] = [
  {
    fg: 'gold-deep',
    bg: 'chalk-1',
    rule: 'gold-deep is a non-text mark on ivory, never text (3.63:1)',
  },
  {
    fg: 'gold-deep',
    bg: 'ivory-ws',
    rule: 'gold-deep is never text on the workspace ivory (3.26:1)',
  },
  { fg: 'gold', bg: 'ivory-ws', rule: 'gold reads only on forest; on ivory it fails even 3:1' },
  { fg: 'white', bg: 'gold', rule: 'no white text on gold' },
];
