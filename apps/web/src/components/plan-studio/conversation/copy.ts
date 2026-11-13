import { HOME_COPY } from '../HomeAsk';

/**
 * BF-020: the conversation's words, by their `copy.md` key (BF-010 copy deck,
 * `TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/design-sheets/copy.md`).
 * Change them there first; the deck is the single source. The honesty labels are not here: they
 * live only in `../honesty.ts`.
 */
export const CONV_COPY = {
  'brand.name': HOME_COPY['brand.name'],
  'conv.title': 'Talk to Tatva',
  'conv.open': 'Talk to Tatva',
  'conv.region_aria': 'Conversation',
  'conv.log_aria': 'Conversation with Tatva',
  'conv.composer_label': 'Tell Tatva what you would like',
  'conv.send': 'Send',
  'conv.reading': 'Reading your message',
  'conv.read_error': 'Something went wrong reading that. Your words are kept.',
  'conv.tatva': 'Tatva',
  'conv.you': 'You',
  'conv.plan_empty': 'Your plan will appear here',
  'conv.not_saved':
    'Not saved on this device. Your conversation will be lost when you close the tab.',
  'common.back': 'Back',
  'common.cancel': 'Cancel',
  'common.close': 'Close',
  'common.retry': 'Try again',
  'not_understood.title': 'I could not understand that yet',
  'not_understood.body': 'Tatva understands sentences like these. Tap one, or write it your way.',
  'understanding.title': 'Here is what I understood',
  'understanding.go': 'Looks right, make my designs',
  'generate.title': 'Making your designs',
  'generate.error': 'Tatva could not make designs just now. Your answers are kept.',
  'sheet.handle_aria': 'Drag to show more of the conversation',
  'sheet.show_more': 'Show more',
  'sheet.show_less': 'Show less',
  'home.continue_draft': 'Continue where I left off',
} as const;

/** The suggestion chips for "I could not understand that yet": the first three home examples. */
export const CONV_SUGGESTIONS = [
  HOME_COPY['home.example.1'],
  HOME_COPY['home.example.2'],
  HOME_COPY['home.example.3'],
] as const;
