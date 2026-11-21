import { SUPPLIER_ENQUIRY_CONSENT_TEXT } from '@tatva/contracts';

/**
 * EC-019 words for the phone's product screens (EC-P-01 to EC-P-06 on the phone). They follow the
 * web's words (`apps/web/src/components/products/copy.ts`, `supplier/copy.ts`) so both read the
 * same; plain British English, sentence case, no em dashes. No price words beyond the honest line
 * (D-EC-0601), no cart or checkout (D-EC-12), no review or rating words (D-EC-10).
 */
export const PRODUCTS_APP = {
  segment: 'Products',
  title: 'Products',
  lede: 'Furniture listed with each supplier’s written permission. Every size says where it came from.',
  searchLabel: 'Search products',
  searchPlaceholder: 'Try “walnut bed” or “sofa”',
  searchOff: 'Search is not available yet. Browse by category instead.',
  photoSearch: 'Search by photo is not set up yet.',
  categories: 'Shop by category',
  rooms: 'Shop by room',
  price: 'Price not shown on Tatva yet',
  sizes: (n: number) => (n === 1 ? '1 size' : `${n} sizes`),
  count: (n: number) => (n === 1 ? '1 product' : `${n} products`),
  empty: 'No products match these filters yet.',
  emptyCatalogue:
    'No products are listed yet. Tatva lists a supplier’s products only with their written permission.',
  emptyCategory:
    'Nothing listed here yet. Tatva lists a supplier’s products only with their written permission.',
  clear: 'Clear filters',
  failed: 'We couldn’t load products. Try again in a moment.',
  tryAgain: 'Try again',
  loading: 'Loading products',
  loadingMore: 'Loading more products',
  offline: 'You are offline. Connect to see products.',
  sortLabel: 'Sort',
  sort: { relevance: 'Best match', name: 'Name', newest: 'Newest', width: 'Narrowest first' },
  verifiedOnly: 'Verified only',
  inCity: 'Available in Gurugram',
  allCategories: 'All',
  backTitle: 'Product',
  gone: 'This product is no longer listed on Tatva.',
  goneBody: 'Its supplier’s permission may have ended, or it was taken off the list.',
  gallery: 'Photos',
  photoOf: (i: number, n: number) => `Photo ${i} of ${n}`,
  noPhoto: 'No photo yet',
  details: 'Details',
  sizesTitle: (n: number) => (n === 1 ? 'Size' : `${n} sizes`),
  finishes: 'Finishes',
  availability: 'Availability',
  noAvailability: 'The supplier has not said where it is available.',
  asOf: (day: string, source: string) => `As of ${day}, from ${source}.`,
  supplier: 'Supplier',
  supplierVerified: (d: string) => `Checked by Tatva on ${d}`,
  noSupplier: 'Listed from the brand’s own specification.',
  visit: 'Visit supplier’s page',
  visitHelp: 'Opens the supplier’s own website.',
  similar: 'Similar products',
  similarHelp: 'Same kind of furniture, sharing style, material or colour, then the nearest size.',
  related: 'Goes well with',
  relatedHelp: 'Pieces that usually sit together, the same brand first.',
  save: 'Save to a board',
  saved: 'Saved',
  by: (brand: string) => `by ${brand}`,
} as const;

export const PROVENANCE_APP = {
  manufacturer_confirmed: 'Maker’s size',
  demo_template: 'Demo size, edit to match your product',
  supplier_stated: 'Supplier’s stated size, not confirmed by the maker',
} as const;

export const AVAILABILITY_APP = {
  available: 'Available',
  made_to_order: 'Made to order',
  not_available: 'Not available',
} as const;

/** "Ask the supplier" and the member's enquiries (EC-017 words on the phone, D-EC-1707). */
export const ASK_APP = {
  button: 'Ask the supplier',
  title: (s: string) => `Ask ${s}`,
  question: 'Your question',
  questionHelp: 'Ask about sizes, materials, finishes or delivery. Up to 2,000 characters.',
  consent: SUPPLIER_ENQUIRY_CONSENT_TEXT,
  send: 'Send question',
  sending: 'Sending',
  sent: 'Sent. You will see the answer in your enquiries.',
  open: 'See your enquiries',
  signIn: 'Sign in to ask the supplier',
  signInReason: 'Sign in to ask the supplier about this product.',
  offline: 'Connect to send your question.',
  needConsent: 'Tick the box to agree before sending.',
  needText: 'Write your question first.',
  failed: 'Your question could not be sent. Try again.',
  limit: 'You have asked a lot of questions in the last hour. Try again later.',
  unavailable: 'This supplier cannot take questions on Tatva yet.',
  mine: 'Your questions to suppliers',
  mineEmpty: 'You have not asked a supplier anything yet.',
  mineEmptyLine: 'Use “Ask the supplier” on any product page.',
  mineFailed: 'Your questions could not be loaded. Try again.',
  status: { open: 'Waiting for an answer', answered: 'Answered', closed: 'Closed' },
  unread: 'New answer',
  you: 'You',
  reply: 'Write again',
  replyLabel: 'Your message',
  replySend: 'Send',
  replyFailed: 'Your message could not be sent. Try again.',
  closedLine: 'This enquiry is closed. Ask again from the product page if you need to.',
  noPhone: 'Your phone number is never shared with the supplier.',
  threadFailed: 'This enquiry could not be opened. Try again.',
  product: 'Product',
} as const;
