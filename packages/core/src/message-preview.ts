/**
 * The one-line preview of a conversation's last message for M-01 rows and the H-11 slot
 * (D-P9-20), as the ConversationRow states draw it (51.1): text shows its snippet, with "You: "
 * for the viewer's own; a call link shows "Call link". System lines and hidden messages have no
 * preview (null): the row shows its status pill instead (Declined, Closed). Amendment A card kinds
 * have their strings reserved here (P9.13-2, D-P9-37) so their phases only switch them on; any
 * other kind has no preview.
 */

export type PreviewKind =
  'text' | 'system' | 'call_link' | 'board' | 'brief' | 'quotation_draft' | 'product' | 'order';

export interface PreviewInput {
  /** A `PreviewKind`, or a kind this version does not know yet (no preview). */
  kind: string;
  snippet: string | null;
  senderIsMe: boolean;
  hidden?: boolean;
  /** A title for the card kinds that name their subject (board, product). */
  title?: string | null;
}

/** Strings reserved for the Amendment A cards (home-navigation "M-01 / Preview strings for cards"). */
export const RESERVED_CARD_PREVIEWS = {
  board: (title: string) => `Shared a board: ${title}`,
  brief: () => 'Sent a brief',
  quotation_draft: () => 'Sent a quotation draft',
  product: (title: string) => `Shared a product: ${title}`,
  order: () => 'Shared an order',
} as const;

export function messagePreview(input: PreviewInput): string | null {
  const you = input.senderIsMe ? 'You: ' : '';
  if (input.hidden) return null;
  switch (input.kind) {
    case 'text':
      return `${you}${(input.snippet ?? '').replace(/\s+/g, ' ').trim()}`;
    case 'call_link':
      return 'Call link';
    case 'system':
      return null;
    case 'board':
    case 'product':
      // A card with no title (a board no longer shared) reads "Shared a board".
      return `${you}${RESERVED_CARD_PREVIEWS[input.kind](input.title ?? '')}`
        .trim()
        .replace(/:$/, '');
    case 'brief':
    case 'quotation_draft':
    case 'order':
      return `${you}${RESERVED_CARD_PREVIEWS[input.kind]()}`;
    default:
      return null;
  }
}
