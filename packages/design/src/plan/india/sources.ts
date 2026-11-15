/**
 * DS-051 sub-task 1: one registry of the sources behind every figure in the India home data
 * (`packages/design/src/plan/india/`). Every figure names a source id from `INDIA_SOURCES`, or the
 * special id `tatva-assumption` with a plain reason. A test walks every figure and fails on an
 * unknown id or an assumption without a reason (DS-051 section 12).
 *
 * The full list, with what each source supports, is in
 * `TATVA-DOCS/32-AI-DESIGN-STUDIO/research/DS-051-indian-home-data.md`.
 */

export interface SourceRef {
  id: string;
  title: string;
  publisher: string;
  edition_or_date: string;
  url: string | null;
  /** ISO date the source was read for Tatva; null when the value is reused from an earlier
   * Tatva study and was not re-read in this pass (the note says which study). */
  accessed: string | null;
  /** True when a person read the figure in the source itself (not a summary). */
  verified: boolean;
  note: string;
}

/** The id a figure carries when it is Tatva's own working value, never a code value. */
export const TATVA_ASSUMPTION = 'tatva-assumption' as const;

/** Where one figure (or one note) comes from. */
export type FigureBasis =
  { source_id: string; clause?: string } | { source_id: typeof TATVA_ASSUMPTION; reason: string };

const MBBL_URL =
  'https://www.mohua.gov.in/static/uploads/2026/07/0e33558a9326c8a89f945cae00cc3647.pdf';

export const INDIA_SOURCES: readonly SourceRef[] = [
  {
    id: 'hbc-2017',
    title: 'Haryana Building Code 2017',
    publisher: 'Town and Country Planning Department, Haryana',
    edition_or_date: '2017, consolidation to 25.05.2023',
    url: null,
    accessed: null,
    verified: true,
    note: 'Room minimums (Table 7.4(1)), door sizes and the one-eighth window ratio, reused as verified from TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE/research/06 and TATVA-DOCS/27/01 (the values in rules.ts and india.ts). DS-017 found a newer consolidation to 13.08.2026 (https://tcpharyana.gov.in/Haryana%20Building%20Code/hbc2017_upto_13082026.pdf); the room values appear unchanged by number but are not yet confirmed clause by clause (DS-017 part B).',
  },
  {
    id: 'mbbl-2016',
    title: 'Model Building Bye-Laws 2016',
    publisher: 'Town and Country Planning Organisation, Ministry of Housing and Urban Affairs',
    edition_or_date: '2016 (revision of MBBL 2004)',
    url: MBBL_URL,
    accessed: '2026-11-08',
    verified: true,
    note: 'National model guidance (advisory, not local law). Read on 8 Nov 2026: definitions 64 (group housing), 75 (loft) and 107 (row housing); clauses 4.6 (ledge or loft) and 4.8 (store room). Its room minimums are DS-017 rows, kept for comparison only.',
  },
  {
    id: 'rera-2016',
    title: 'The Real Estate (Regulation and Development) Act, 2016',
    publisher: 'Government of India (Gazette of India Extraordinary, 26 March 2016)',
    edition_or_date: 'Act No. 16 of 2016, section 2(k)',
    url: 'https://udd.tripura.gov.in/sites/default/files/2023-10/The%20Real%20Estate%20%28Regulation%20And%20Development%20%29%20Act%2C%202016_compressed.pdf',
    accessed: '2026-11-08',
    verified: true,
    note: 'Carpet area; read by DS-017 (source S6) in the Gazette copy hosted by the Government of Tripura.',
  },
  {
    id: 'ibm-imy-2019-dimension-stones',
    title:
      'Indian Minerals Yearbook 2019, Part III, 30.21 Slate, Sandstone and Other Dimension Stones',
    publisher: 'Indian Bureau of Mines, Ministry of Mines',
    edition_or_date: '58th edition (final release)',
    url: 'https://ibm.gov.in/writereaddata/files/05022022154826Slate_Other%20Dimension_2019.pdf',
    accessed: '2026-11-08',
    verified: true,
    note: 'Where Kota, Shahabad, Kadapa and Jaisalmer limestones, slate, basalt and laterite are quarried and what they are used for in buildings.',
  },
  {
    id: 'ibm-imy-2022-laterite',
    title: 'Indian Minerals Yearbook 2022, Part III, 30.14 Laterite',
    publisher: 'Indian Bureau of Mines, Ministry of Mines',
    edition_or_date: '61st edition (advance release, March 2024)',
    url: 'https://ibm.gov.in/writereaddata/files/17127559746616950638a6elaterite.pdf',
    accessed: '2026-11-08',
    verified: true,
    note: 'Laterite in coastal Kerala and Karnataka; use as a building stone for light walls; IS 3620:1979 for laterite masonry.',
  },
  {
    id: 'gi-405-makrana-marble',
    title: 'Geographical Indication Application 405, Makrana Marble',
    publisher: 'Geographical Indications Registry, Government of India',
    edition_or_date: 'Registered; Journal No. 64; certificate dated 30.03.2015',
    url: 'https://search.ipindia.gov.in/GIRPublicSearch/Application/Details/405',
    accessed: '2026-11-08',
    verified: true,
    note: 'Makrana marble, natural goods (class 19), Rajasthan.',
  },
  {
    id: 'whe-154-assam-type-house',
    title: 'Assam-type House, India (World Housing Encyclopedia report 154)',
    publisher: 'World Housing Encyclopedia (H. Kaushik and K. S. Ravindra Babu, IIT Guwahati)',
    edition_or_date: 'Report 154 (no publication year shown on the page read)',
    url: 'https://wheki-dev.globalquakemodel.org/reports/report_154',
    accessed: '2026-11-08',
    verified: true,
    note: 'Bamboo or timber frames with ikra reed panels plastered with mud or mortar; corrugated iron or thatch roofs; Assam and Sikkim.',
  },
  {
    id: 'nkba-kpg',
    title: 'Kitchen Planning Guidelines with Access Standards',
    publisher: 'National Kitchen and Bath Association (NKBA), United States',
    edition_or_date: 'Code references IRC 2015 and ICC A117.1-2009; PDF dated 28 Apr 2022',
    url: 'https://kb.nkba.org/uploads/2022/05/Kitchen-Planning-Guidelines.pdf',
    accessed: '2026-11-12',
    verified: true,
    note: 'DS-052: Guidelines 3 (work triangle), 6 (work aisle), 7 (walkway), 12 (preparation area) and 25 (counter depth and frontage) read in the PDF text on 12 Nov 2026. BF-090 read Guideline 9 (seating clearance: 9a, 610 mm wide knee space for each seated diner at a 762 mm high table) and Guideline 25 (countertop 610 mm deep) again in the same PDF on 16 Nov 2026. Good-practice guidance from a United States professional body, not Indian law.',
  },
  {
    id: 'vastu-popular-practice',
    title: 'Popular Vastu practice',
    publisher: 'No single authority (SD-13 and F-15 open)',
    edition_or_date: 'Not applicable',
    url: null,
    accessed: null,
    verified: false,
    note: 'A preference, not a building rule (29-KB _CONVENTIONS rule 6). The three default preferences are supported by the two published guides below; which rule-set source Tatva adopts is the founder decision SD-13 (F-15).',
  },
  {
    id: 'designcafe-vastu-2026',
    title: 'Basic Vastu tips for home',
    publisher: 'DesignCafe (Mohita Adhvaryu)',
    edition_or_date: '26 Jan 2026',
    url: 'https://www.designcafe.com/blog/home-interiors/basic-vastu-tips-for-home/',
    accessed: '2026-11-08',
    verified: true,
    note: 'A published interior-firm guide: kitchen south-east (north-west as an alternative), bedroom south-west, pooja east or north-east. A guide, not a classical text.',
  },
  {
    id: 'livspace-vastu-2022',
    title: 'Basic Vastu for home',
    publisher: 'Livspace',
    edition_or_date: '14 Sep 2022',
    url: 'https://www.livspace.com/in/magazine/basic-vastu-home',
    accessed: '2026-11-08',
    verified: true,
    note: 'A published interior-firm guide: kitchen south-east, master bedroom south-west; no pooja direction on this page. A guide, not a classical text.',
  },
];

/** The source with this id, or undefined. */
export function sourceRef(id: string): SourceRef | undefined {
  return INDIA_SOURCES.find((s) => s.id === id);
}

/** True for a registered id or `tatva-assumption`. */
export function isKnownSourceId(id: string): boolean {
  return id === TATVA_ASSUMPTION || INDIA_SOURCES.some((s) => s.id === id);
}

/** A problem with one figure's basis, or null when it is sound. */
export function figureBasisProblem(b: FigureBasis): string | null {
  if (!isKnownSourceId(b.source_id)) return `unknown source id ${b.source_id}`;
  if (b.source_id === TATVA_ASSUMPTION) {
    const reason = (b as { reason?: string }).reason;
    if (!reason || !reason.trim()) return 'a Tatva assumption without a reason';
  }
  return null;
}

/** One readable line for a figure: the source title and edition (and clause), or the
 * assumption label with its reason. */
export function sourceLine(b: FigureBasis): string {
  if (b.source_id === TATVA_ASSUMPTION) {
    return `Tatva assumption: ${(b as { reason: string }).reason}`;
  }
  const s = sourceRef(b.source_id);
  if (!s) return `Unknown source (${b.source_id})`;
  const clause = 'clause' in b && b.clause ? `, ${b.clause}` : '';
  return `${s.title}, ${s.edition_or_date}${clause}`;
}

/** A plain basis label for badges: a code value, national guidance, or a Tatva guide. */
export function basisLabel(
  b: FigureBasis,
): 'Regulation' | 'National guidance' | 'Tatva guide' | 'Published source' {
  if (b.source_id === TATVA_ASSUMPTION) return 'Tatva guide';
  if (b.source_id === 'hbc-2017') return 'Regulation';
  if (b.source_id === 'mbbl-2016') return 'National guidance';
  return 'Published source';
}
