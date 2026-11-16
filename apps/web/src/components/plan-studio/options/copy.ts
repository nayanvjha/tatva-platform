/**
 * BF-050: the option cards' words, by their `copy.md` key (BF-010 copy deck,
 * `TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/design-sheets/copy.md`). Change
 * them there first; the deck is the single source. The honesty labels are not here: they live
 * only in `../honesty.ts`. The measured lines (strengths, differences, checks, Vastu, the
 * cannot-fit sentence) are templates in `@tatva/design`'s `options-view.ts`, listed in the deck.
 */
export const OPTIONS_COPY = {
  'options.title': 'Here are {n} designs for your home',
  'options.title_fewer': 'Tatva found {n} designs that fit your plot',
  'options.title_one': 'Tatva found 1 design that fits your plot',
  'options.sub':
    'Each one fits your plot and your answers. Pick one to start with; you can change anything later.',
  'options.fewer_why': 'A third design would break one of the checks, so Tatva is not showing it.',
  'options.name': 'Design {letter}',
  'options.choose': 'Choose',
  'options.choose_aria': 'Choose design {letter}',
  'options.compare': 'Compare designs',
  'options.list_aria': 'Designs',
  'options.area_units': 'Built-up area {area}',
  'options.plot_not_checked': 'Plot limits not checked',
  'options.honest':
    "Every design shown passes Tatva's important checks for your plot. This is a screening check, not a building approval.",
  'options.larger': 'See it larger',
  'options.larger_aria': 'See design {letter} larger',
  'options.prev': 'Previous',
  'options.next': 'Next',
  'options.position': '{i} of {n}',
  'options.bot': 'Here are {n} designs for your {bhk} on a {plot} plot.',
  'options.bot_one': 'Here is {n} design for your {bhk} on a {plot} plot.',
  'options.relax_chosen': 'You chose: {change}',
  'options.undo': 'Undo my last change',
  'options.undone': 'You undid: {change}',
  'options.stale': 'Make new designs with your changes?',
  'options.stale_go': 'Make new designs',
  'options.living': 'Living room',
  'options.master': 'Main bedroom',
  'options.open_space': 'Open space on the plot',
  'generate.fitting': 'Fitting {rooms} on your plot',
  'generate.error': 'Tatva could not make designs just now. Your answers are kept.',
  'common.retry': 'Try again',
  'common.close': 'Close',
  'compare.title': 'Compare designs',
  'compare.back': 'Back to the designs',
  'compare.diff_title': 'What is different',
  'compare.same': 'These designs differ mainly in where the rooms sit; the sizes are similar.',
  'cannot_fit.choose': 'What would you like to change?',
  'cannot_fit.promise': 'Tatva will not show you a design that breaks these limits.',
  'cannot_fit.change_answers': 'Change my answers',
  'cannot_fit.source': 'Source: {source}',
  'status.ok': 'Looks good',
  'status.attention': 'Needs attention',
  // BF-051: regenerate with locks and preferences.
  'regen.button': 'Show me other designs',
  'regen.chips_aria': 'What you would like more of',
  'regen.chip.bigger_living': 'Bigger living room',
  'regen.chip.lower_cost': 'More affordable',
  'regen.chip.more_light': 'More light',
  'regen.chip.vastu': 'Follow Vastu',
  'regen.working': 'Trying new layouts that keep your {kept}',
  'regen.working_plain': 'Trying new layouts',
  'regen.title': 'Here are {n} new designs. Your current design is first, so you can compare.',
  'regen.title_one': 'Here is 1 new design. Your current design is first, so you can compare.',
  'regen.kept': 'Kept: {kept}.',
  'regen.current_name': 'Your current design',
  'regen.current_line': 'The design you have now',
  'regen.keep_current': 'Keep my current design',
  'regen.choose_aria': 'Choose new design {letter}',
  'regen.announce': '{n} new designs and your current design',
  'regen.announce_one': '1 new design and your current design',
  'regen.what_changed': 'What changed',
  'regen.stop_keeping': 'Stop keeping {thing}',
  'regen.confirm_yes': 'Yes, stop keeping it',
  'regen.confirm_no': 'No, keep it',
  'regen.error': 'Tatva could not make new designs just now. Your current design is unchanged.',
  'regen.lower_cost_cause':
    'Asking for a more affordable option made the home too small for these rooms.',
  'regen.chosen': 'You chose a new design. Your previous design is saved as a version.',
  'regen.version_before': 'Before new designs',
  'regen.version_replaced': 'Before choosing a new design',
  'regen.keep_needs_plan': 'Choose a design first. Then Tatva can keep its rooms.',
  'regen.summary': 'New designs: {what}',
  'regen.summary_plain': 'New designs',
  // BF-102: compare two options in 3D.
  'compare3d.open': 'See both in 3D',
  'compare3d.pick': 'Compare in 3D: choose two options',
  'compare3d.pick_one': 'Design {letter}',
  'compare3d.side': 'Option {letter}',
  'compare3d.choose': 'Choose Option {letter}',
  'compare3d.back': 'Back to compare',
  'compare3d.one_at_a_time': 'Showing one option at a time on this device.',
  'compare3d.building': 'Building both homes in 3D',
  'compare3d.aria': '3D view of Option {letter}',
  'compare3d.toggle_aria': 'Which option to show',
  'compare3d.failed': 'This option could not be shown in 3D. You can still compare it in 2D.',
  'compare3d.floor_only': 'Showing the {floor} only. Whole-house 3D with all floors comes later.',
} as const;

export type OptionsCopyKey = keyof typeof OPTIONS_COPY;

/** Fills `{name}` placeholders. Values are plain text, never markup. */
export function fill(s: string, values: Record<string, string>): string {
  return s.replace(/\{([a-z_]+)\}/g, (m, k: string) => values[k] ?? m);
}
