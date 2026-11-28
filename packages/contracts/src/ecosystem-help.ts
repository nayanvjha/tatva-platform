/**
 * EC-X-05 Help (EC-003): "How Tatva AI works" and "What the labels mean", one copy set for the app
 * and the web so both say the same words. The labels are the honesty vocabulary of the home design
 * spec (TATVA-DOCS/36-HOME-DESIGN-ECOSYSTEM/04, section 2); later prompts show them on screens and
 * must use these exact words. PROPOSED wording for the explanations.
 */
export interface HelpTerm {
  term: string;
  meaning: string;
}

export interface HelpSection {
  title: string;
  intro?: string;
  terms: readonly HelpTerm[];
  /** A fixed closing line, shown as written. */
  footer?: string;
}

export const ECOSYSTEM_HELP: {
  title: string;
  ai: { title: string; lines: readonly string[] };
  labels: { title: string; sections: readonly HelpSection[] };
} = {
  title: 'Help',
  ai: {
    title: 'How Tatva AI works',
    lines: [
      'Tatva AI helps with words and pictures: reading a room photo, turning your words into a brief, and drawing ideas for a room.',
      'Everything Tatva AI makes is marked "Made with Tatva AI". A Tatva AI picture is an idea, not a plan: it is not measured and it is not a building drawing.',
      "Sizes, areas, quantities and costs come from Tatva's own fixed calculations, never from Tatva AI.",
      'Tatva AI never shows a made-up answer. If a feature is not ready in this version, it says "Not set up yet" and keeps your photo and choices.',
      'Nothing is sent to Tatva AI until you agree, and you can turn Tatva AI off any time in Account.',
      // EC-022 (spec 12.4.5, D-EC-03): the configured AI services run outside India, so say so wherever
      // photos go to AI. The phone consent sheet and privacy page say it too.
      'Photos and words you use with AI are sent to an outside AI service and may be processed outside India.',
    ],
  },
  labels: {
    title: 'What the labels mean',
    sections: [
      {
        title: 'Products in a design',
        terms: [
          {
            term: 'Exact product',
            meaning: 'This real product was used to make the design.',
          },
          {
            term: 'Similar product',
            meaning:
              'A real product that looks like the item in the design. Looks similar, not the same item.',
          },
          {
            term: 'Tatva AI approximation',
            meaning: 'Drawn by Tatva AI. Not a real product. It has no price and cannot be bought.',
          },
          {
            term: 'Custom concept',
            meaning:
              'Meant to be made to order, for example built-in storage. Ask a professional for a price.',
          },
        ],
      },
      {
        title: 'Prices, sizes and stock',
        terms: [
          { term: 'Verified', meaning: 'Checked with the supplier or brand on the date shown.' },
          {
            term: 'Indicative',
            meaning: 'From a source that allowed us to use it, not confirmed for a purchase.',
          },
          { term: 'Unverified', meaning: 'Not yet checked by Tatva staff.' },
          { term: 'Unavailable', meaning: 'Out of stock or no longer offered by this supplier.' },
          { term: 'Discontinued', meaning: 'The brand has stopped making it.' },
        ],
      },
      {
        title: "Tatva AI and Tatva's own tools",
        terms: [
          { term: 'Made with Tatva AI', meaning: 'Tatva AI made this picture or text.' },
          {
            term: 'Tatva AI image, not a plan',
            meaning: 'A picture for ideas. It is not measured and cannot be built from.',
          },
          {
            term: 'Not set up yet',
            meaning:
              'The feature is switched on for testing but something it needs is missing, so it shows no result.',
          },
          {
            term: 'Rule-based, not Tatva AI',
            meaning: "Tatva's fixed reader worked this out from your words. No Tatva AI was used.",
          },
        ],
      },
      {
        title: 'Measurements',
        terms: [
          {
            term: 'Estimated',
            meaning:
              'Typed by you, suggested by Tatva, or traced from a drawing without a known scale.',
          },
          {
            term: 'Calibrated',
            meaning: 'Taken from a plan with a known scale or a laser reading.',
          },
          { term: 'Site verified', meaning: 'Confirmed on site by a named person.' },
          {
            term: 'No size yet',
            meaning:
              'A room started from a photo. Add two wall lengths to see areas and quantities.',
          },
        ],
      },
      {
        title: 'Vastu',
        intro: 'Vastu results use only these words, always with their reasons.',
        terms: [
          {
            term: 'Strongly aligned with your preferences',
            meaning: 'Matches the preferences you chose.',
          },
          { term: 'Mostly aligned', meaning: 'Matches most of them.' },
          { term: 'Some considerations', meaning: 'A few points you may want to look at.' },
          {
            term: 'Alternative suggested',
            meaning: 'Tatva shows another arrangement to consider.',
          },
          { term: 'Not evaluated', meaning: 'North or the plot facing is not set yet.' },
        ],
        footer: 'Vastu is traditional guidance. It is not a building rule or an engineering check.',
      },
      {
        title: 'Estimates',
        terms: [
          {
            term: 'Indicative estimate',
            meaning:
              'Worked out by Tatva from listed prices and rates, each with its source and date.',
          },
          {
            term: 'Supplier quotation',
            meaning: 'A document a named supplier or professional sent you.',
          },
          {
            term: 'No rate yet',
            meaning: 'The quantity is counted but there is no price for it yet.',
          },
        ],
      },
    ],
  },
};
