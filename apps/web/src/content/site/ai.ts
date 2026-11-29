import type { FeatureFlagId } from '@tatva/contracts';

/**
 * G-04 task 4: the AI capabilities page (`docs/05_WEBSITE.md` 4.10). Only built capabilities are
 * listed; each row's status is read live from the registry. A switched-off row is absent.
 */
export interface AiCapabilityRow {
  flag: FeatureFlagId;
  name: string;
  does: string;
  needs: string;
  doesNot: string;
}

export const AI_COPY = {
  metaTitle: 'How Tatva AI works',
  metaDescription:
    'What each Tatva AI feature does, what it needs, what it does not do, and whether it is ready on this version.',
  title: 'How Tatva AI works',
  lede: 'Each Tatva AI feature, what it needs, and what it does not do. Everything Tatva AI makes is marked "Made with Tatva AI".',
  columns: {
    name: 'Feature',
    does: 'What it does',
    needs: 'What it needs',
    doesNot: 'What it does not do',
    status: 'Status',
  },
  live: 'Live',
  notSetUp: 'Not set up yet',
  label: 'Made with Tatva AI',
  outsideIndia:
    'Photos and words you use with AI are sent to an outside AI service and may be processed outside India.',
  help: 'Read what the labels mean',
  rows: [
    {
      flag: 'photo_analysis',
      name: 'Room reading',
      does: 'Reads the walls, windows and furniture in a room photo.',
      needs: 'A photo of a room',
      doesNot: 'Measure the room. Sizes from a photo are Estimated.',
    },
    {
      flag: 'design_brief',
      name: 'Design brief',
      does: 'Turns your words into a short brief for the room.',
      needs: 'Your words',
      doesNot: 'Choose products or prices for you.',
    },
    {
      flag: 'moodboard',
      name: 'Moodboard',
      does: 'Suggests words and colour values for a look.',
      needs: 'Your words or a brief',
      doesNot: 'Draw pictures.',
    },
    {
      flag: 'ai_redesign',
      name: 'Room redesign',
      does: 'Draws design ideas for a room from its photo.',
      needs: 'A photo of a room',
      doesNot: 'Make a plan. A Tatva AI picture is an idea, not a plan.',
    },
    {
      flag: 'plan_ai',
      name: 'Plan help',
      does: 'Helps read and draft a house plan from your words.',
      needs: 'Your plot and rooms',
      doesNot: 'Replace an architect or a building approval.',
    },
    {
      flag: 'spatial_ai',
      name: 'Plan explanations',
      does: 'Explains the checks on a plan in plain words.',
      needs: 'A plan',
      doesNot: 'Change the checks. They are fixed rules, not Tatva AI.',
    },
  ] satisfies AiCapabilityRow[],
} as const;
