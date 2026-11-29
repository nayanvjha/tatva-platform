/** G-04 task 4: the Studio product page (`docs/05_WEBSITE.md` 4.8). */
export const STUDIO_COPY = {
  metaTitle: 'Studio: redesign a room from a photo',
  metaDescription:
    'Upload a photo of your room, read its layout, get design ideas, edit one part and keep every version. Sizes from a photo are estimated.',
  title: 'Redesign a room from a photo',
  lede: 'Start from a photo of your room. Studio reads the room, suggests ideas and keeps your original.',
  points: [
    { title: 'Photo in', body: 'Add a photo of the room as it is today.' },
    {
      title: 'Room reading',
      body: 'Studio reads walls, windows and furniture. Sizes from a photo are Estimated.',
    },
    { title: 'Ideas', body: 'Get design ideas in the styles you choose.' },
    { title: 'Edit one part', body: 'Change one area and keep the rest of the room.' },
    { title: 'Versions', body: 'Every version is kept, with the original photo.' },
  ],
  tryIt: 'Try it',
  aiOff: "Tatva AI designs aren't switched on for this test version yet.",
  demoTitle: 'A real result',
  notSetUp: 'Not set up yet',
  demoNotSetUp: 'No approved example is ready to show here yet.',
} as const;
