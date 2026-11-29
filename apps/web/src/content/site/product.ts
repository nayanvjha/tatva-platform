/**
 * G-04 task 3: the product overview (`docs/05_WEBSITE.md` 4.2): the connected journey as eight
 * numbered steps. A step that is not built on this version says "Not set up yet" plainly.
 */
export type JourneyStepKey =
  'discover' | 'save' | 'studio' | 'edit' | 'canvas' | 'variations' | 'animate' | 'export';

export interface JourneyStep {
  key: JourneyStepKey;
  title: string;
  body: string;
}

export const PRODUCT_COPY = {
  metaTitle: 'How Tatva works: from an idea to a finished design',
  metaDescription:
    'Find ideas, save them, design a room in Studio, edit it, compare versions and share the result. Each step says plainly whether it is ready on this version.',
  title: 'From an idea to a finished design',
  lede: 'Eight steps, connected. Each one says plainly whether it is ready on this version of Tatva.',
  notSetUp: 'Not set up yet',
  live: 'Ready',
  inApp: 'In the Tatva app',
  open: 'Open',
  steps: [
    {
      key: 'discover',
      title: 'Discover',
      body: 'Browse rooms by verified professionals and products from suppliers.',
    },
    { key: 'save', title: 'Save', body: 'Keep the ideas you like on a board.' },
    {
      key: 'studio',
      title: 'Design in Studio',
      body: 'Start from a photo of your room and get design ideas.',
    },
    { key: 'edit', title: 'Edit', body: 'Change one part of a design and keep the rest.' },
    {
      key: 'canvas',
      title: 'Arrange on a board',
      body: 'Lay out images, products and notes together.',
    },
    {
      key: 'variations',
      title: 'Compare versions',
      body: 'See versions side by side. The original is always kept.',
    },
    { key: 'animate', title: 'Animate', body: 'Turn a design into a short clip.' },
    {
      key: 'export',
      title: 'Share and export',
      body: 'Send a link or a file to your family or a professional.',
    },
  ] satisfies JourneyStep[],
} as const;
