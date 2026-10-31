/**
 * Design Studio Phase 1 copy (28-DESIGN-STUDIO doc 08). British spelling, no em dashes. The
 * category names come from the server (PROPOSED, DS-08); only "All" is the app's own.
 */
export const STUDIO = {
  title: 'Design Studio',
  entryEyebrow: 'New',
  entryBody: 'Curated Indian homes by verified professionals, by room and style.',
  entryLabel: 'Open Design Studio',
  intro: 'Real homes by verified professionals. Save what you love to a board.',
  all: 'All',
  categories: 'Categories',
  filters: 'Filters',
  filtersCount: (n: number) => `Filters (${n})`,
  clear: 'Clear',
  apply: 'Show designs',
  rooms: 'Room',
  styles: 'Style',
  list: 'Designs',
  listFor: (category: string) => `Designs for ${category}`,
  tileLabel: (title: string, maker: string, seed: boolean) =>
    `${title}, by ${maker}${seed ? ', sample' : ''}`,
  seedNote: "Sample design for staging, from Tatva's own photo library.",
  moreIn: (category: string) => `More in ${category}`,
  save: 'Save',
  saved: 'Saved',
  seeProject: 'See the project',
  gone: 'This design is no longer available.',
  goneBody: 'It may have been removed by its professional. Browse the Studio for more.',
  backToStudio: 'Back to Design Studio',
  loadError: 'Could not load this design.',
  tryAgain: 'Try again',
  colours: 'Colours in this design',
} as const;
