/**
 * The published ordering text (DISCOVERY-004, `meta.ordering_explained`), as the main sheet
 * `tatva-discover` "H-30 / Ordering sheet" draws it: four ruled lines, then the no-payment line.
 * Lines are separated by "\n" so the app and web can set each on its own rule. The wording is
 * PROPOSED in the sheet and waits for counsel (QA-27, D-P8-49); changing the rule means changing
 * this text and recording a decision (DISCOVERY-004 rule 4).
 */
export const ORDERING_EXPLAINED = [
  'We show only professionals Tatva has verified.',
  'Results are ordered by how well they match the trade and area you chose,',
  'then how complete their profile is,',
  'then how recently they added work.',
  'No one pays to appear higher.',
].join('\n');
