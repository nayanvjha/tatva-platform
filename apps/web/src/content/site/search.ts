/** G-04 task 6: the site search page (`docs/05_WEBSITE.md` 4.5). No photo search. */
export const SEARCH_COPY = {
  title: 'Search',
  label: 'Search designs, products and professionals',
  placeholder: 'For example, pooja corner',
  submit: 'Search',
  groups: { designs: 'Designs', products: 'Products', professionals: 'Professionals' },
  seeAll: 'See all',
  empty: (q: string) => `No results for "${q}"`,
  suggestions: 'Popular searches',
  failed: "Search isn't working right now. Try again in a moment.",
  photo: 'Search by photo is not set up.',
} as const;
