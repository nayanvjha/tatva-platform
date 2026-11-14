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
  // BF-021: the requirement conversation (understanding card, question card, flow).
  'badge.said': 'You said',
  'badge.assumed': 'Tatva assumed',
  'badge.unknown': 'Not known yet',
  'understanding.quote': 'From your words: "{quote}"',
  'understanding.line.home': 'Type of home',
  'understanding.line.plot': 'Plot',
  'understanding.line.plot_area': 'Plot area',
  'understanding.line.floors': 'Floors',
  'understanding.line.bedrooms': 'Bedrooms',
  'understanding.line.bathrooms': 'Bathrooms',
  'understanding.line.kitchen': 'Kitchen',
  'understanding.line.parking': 'Parking',
  'understanding.line.facing': 'Front faces',
  'understanding.line.extras': 'Extra rooms',
  'understanding.line.elders': 'Bedroom for elders on the ground floor',
  'understanding.line.vastu': 'Vastu',
  'understanding.line.budget': 'Budget',
  'understanding.line.units': 'Sizes in',
  'question.not_sure': "I'm not sure",
  'question.type': 'Type my answer',
  'question.type_label': 'Your answer',
  'question.use_answer': 'Use this answer',
  'question.type_error': 'I could not read that as an answer. You can pick an option or try again.',
  'question.option_error': 'That answer could not be used. Please try another option.',
  'question.your_answer': 'Your answer: {answer}',
  'question.assumed_line': 'Tatva assumed: {value}, you can change this',
  'value.floors_one': 'One floor',
  'value.bedroom_one': '1 bedroom',
  'value.bedrooms': '{n} bedrooms',
  'question.facing.not_sure_reply':
    'That is fine. Vastu and sunlight checks will show "Not checked" until you add the direction.',
  'flow.ready': 'I have what I need to start. You can change anything before I make your designs.',
  'flow.make': 'Make my designs',
  'flow.upload': HOME_COPY['home.upload'],
  'flow.type_later': 'Type the size later',
  'flow.confirm_interim':
    'Making designs from this screen arrives in the next update. You can use Other ways to start meanwhile.',
} as const;

/** Fills "{name}" placeholders by name; an unknown one is left as written. */
export const fill = (s: string, values: Record<string, string>): string =>
  s.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);

/** The suggestion chips for "I could not understand that yet": the first three home examples. */
export const CONV_SUGGESTIONS = [
  HOME_COPY['home.example.1'],
  HOME_COPY['home.example.2'],
  HOME_COPY['home.example.3'],
] as const;
