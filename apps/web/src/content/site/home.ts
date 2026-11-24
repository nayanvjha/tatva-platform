import type { SiteCtaId } from '@tatva/contracts';

/**
 * G-04 task 1: the editorial homepage words (`docs/05_WEBSITE.md` 4.1). British spelling, no
 * figures: any number on the page is read from the API at render time.
 */
export const HOME_COPY = {
  metaTitle: 'Tatva: design your home in Gurugram',
  metaDescription:
    'Plan a house, redesign a room from a photo, find ideas and products, and work with home professionals whose documents Tatva has checked.',
  headline: 'What would you like to design today?',
  lede: 'Plan a home, find ideas and products, and work with home professionals in Gurugram whose documents Tatva has checked.',
  primaryCta: { id: 'start_designing' as SiteCtaId, label: 'Start designing', href: '#start' },
  scene: {
    title: 'One room, two lights',
    daylight: 'Daylight',
    evening: 'Evening',
    toggleLabel: 'Light in the room',
  },
  compare: {
    title: 'Before and after',
    body: 'A real redesign from a photo of the room. The original is always kept.',
    before: 'Before',
    after: 'After',
    handle: 'Drag to compare before and after',
  },
  choices: { title: 'Start with what you have' },
  tour: { title: 'What Tatva does', body: 'Screens captured from the app as it is today.' },
  professionals: {
    title: 'Verified home professionals in Gurugram',
    body: 'Tatva checks identity and business documents before a profile is shown.',
    all: 'See all professionals',
  },
  trust: { title: 'How Tatva works with you' },
} as const;
