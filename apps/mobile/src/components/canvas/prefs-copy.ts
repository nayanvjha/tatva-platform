/**
 * MB-7 Ideas preferences copy (prompt 08 section 9). No drawn frame exists for the picker (OD-13
 * note in the phase record); the strings are the prompt's, verbatim.
 */
export const PREFS = {
  title: 'What are you looking for?',
  helper: 'Pick up to 3 rooms and 3 styles. You can change this in Account.',
  rooms: 'Rooms',
  styles: 'Styles',
  show: 'Show me these',
  skip: 'Skip',
  clear: 'Clear',
  stylesFailed: "Couldn't load styles",
  stylesLoading: 'Loading styles',
  counter: (n: number, max: number) => `${n} of ${max}`,
  because: (labels: string[]) => `Because you chose ${labels.join(', ')}`,
  showEverything: 'Show everything',
  showingEverything: 'Showing everything',
  useMine: 'Use my preferences',
  widened: (label: string) => `Showing everything: not enough ${label} ideas yet`,
  accountRow: "What you're looking for",
  notSet: 'Not set',
  /** TC-6a (D-TC-94): opens ST-05 Interests from the "Why these" line. */
  editInterests: 'Edit interests',
};
