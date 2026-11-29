/** G-04 task 4: the professionals landing block (`docs/05_WEBSITE.md` 4.11). */
export const PROFESSIONALS_COPY = {
  forPros: 'For interior designers and architects',
  forProsBody: 'Tools for the work you already do with clients in Gurugram.',
  tools: [
    {
      needsPlan: true,
      title: 'Plan Studio',
      body: 'Draw plans, check them and export drawing sheets and DXF files.',
    },
    {
      needsPlan: true,
      title: 'Quantities',
      body: 'Bills of quantities from a plan, without rates on the member side.',
    },
    {
      needsPlan: false,
      title: 'Verified profile',
      body: 'Show your work with a profile Tatva has checked.',
    },
  ],
  verifiedTitle: 'What Tatva verified',
  verifiedBody:
    'Before a profile is shown, Tatva checks a government photo ID and a business document. Each profile lists the checks that were made and when.',
  create: 'Create a professional profile',
} as const;
