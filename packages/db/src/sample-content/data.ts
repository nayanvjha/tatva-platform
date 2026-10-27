/**
 * The staging sample catalogue (first-open release, D-FO-01, D-FO-02). Fifteen fictional
 * professionals across the six main trades of seed 003, spread over seeded Gurugram localities
 * (DLF Phase 4 and Sector 56 among them). Every name is invented; the record is always labelled
 * "Sample" in the app and on the web, and `slug` always starts with `sample-`.
 *
 * Photos are Tatva's own design assets (founder decision D2), copied to `../../sample-content/photos`
 * as long-edge 1600 px JPEGs. No photo appears twice for the same professional (a test checks it).
 */

export type SampleRoom =
  | 'living'
  | 'bedroom'
  | 'master_bedroom'
  | 'kitchen'
  | 'dining'
  | 'bathroom'
  | 'balcony'
  | 'study'
  | 'other';

export interface SamplePhoto {
  /** File name without `.jpg` in sample-content/photos. */
  name: string;
  room: SampleRoom;
  caption: string;
  /** Controlled tags (seed 007) as `kind:slug`; unknown ones are skipped, never created. */
  tags: readonly string[];
}

export const SAMPLE_PHOTOS: Readonly<Record<string, SamplePhoto>> = Object.fromEntries(
  (
    [
      [
        'terrace-arch-olive',
        'balcony',
        'Limewashed terrace arch framing the hills',
        ['feature:arched-opening', 'theme:premium'],
      ],
      [
        'terrace-arch-lounge',
        'balcony',
        'Terrace lounge under a deep arch',
        ['feature:arched-opening', 'furniture:sofa'],
      ],
      [
        'living-panelled-cove',
        'living',
        'Fluted wood panelling with warm cove light',
        ['feature:wall-panelling', 'lighting:cove', 'furniture:sofa'],
      ],
      [
        'bathroom-stone-walnut',
        'bathroom',
        'Stone walls and a walnut vanity',
        ['material:walnut', 'lighting:cove'],
      ],
      [
        'bedroom-panelled-headboard',
        'master_bedroom',
        'Panelled headboard wall in oak veneer',
        ['furniture:headboard', 'furniture:bed', 'material:veneer'],
      ],
      [
        'kitchen-olive-modular',
        'kitchen',
        'Olive modular kitchen with tall storage',
        ['feature:built-in-storage', 'material:laminate'],
      ],
      ['carpenter-at-work', 'other', 'Shaping fluted panels on site', ['material:oak']],
      [
        'electrical-rewiring',
        'other',
        'Concealed conduit rewiring before plaster',
        ['theme:low-maintenance'],
      ],
      [
        'living-evening-mandir',
        'living',
        'Evening living room with a mandir niche',
        ['furniture:mandir-unit', 'lighting:cove', 'furniture:sofa'],
      ],
      [
        'renovation-in-progress',
        'other',
        'Renovation in progress, joinery going in',
        ['feature:built-in-storage'],
      ],
      [
        'balcony-garden',
        'balcony',
        'Balcony garden with a cane chair',
        ['material:cane', 'lighting:natural-light'],
      ],
      ['contractor-on-site', 'other', 'Site walk-through with the client', []],
      [
        'basin-stone-detail',
        'bathroom',
        'Carved stone basin and wall mixer',
        ['material:concrete'],
      ],
      [
        'living-arch-serene',
        'living',
        'Calm living room under a soft arch',
        ['feature:arched-opening', 'furniture:sofa'],
      ],
      [
        'arch-window-tree',
        'living',
        'Arched opening with an olive tree',
        ['feature:arched-opening', 'lighting:natural-light'],
      ],
      [
        'textured-wall-stone',
        'living',
        'Hand-trowelled texture on a feature wall',
        ['feature:feature-wall', 'material:concrete'],
      ],
      [
        'dining-pendant-warm',
        'dining',
        'Round dining table under a brass pendant',
        ['lighting:pendant', 'furniture:dining-table', 'furniture:dining-chair'],
      ],
      ['materials-shelf', 'other', 'Sample shelf of stone and textures', ['furniture:bookshelf']],
      [
        'reading-chair-panelling',
        'study',
        'Reading corner against fluted panelling',
        ['furniture:armchair', 'feature:wall-panelling'],
      ],
      [
        'cane-chair-corner',
        'living',
        'Cane chair in a sunlit corner',
        ['material:cane', 'lighting:natural-light'],
      ],
      [
        'living-wide-limewash',
        'living',
        'Limewashed living room, wide view',
        ['furniture:sofa', 'theme:low-maintenance'],
      ],
      [
        'dining-wide-oak',
        'dining',
        'Oak dining room with open shelving',
        ['material:oak', 'furniture:dining-table'],
      ],
      [
        'kitchen-wide-island',
        'kitchen',
        'Kitchen island with bar stools',
        ['feature:island', 'furniture:bar-stool'],
      ],
      [
        'living-evening-window',
        'living',
        'Corner window seat at dusk',
        ['lighting:natural-light', 'furniture:sofa'],
      ],
      [
        'carpenter-joinery-detail',
        'other',
        'Joinery detail, fluted oak',
        ['material:oak', 'feature:wall-panelling'],
      ],
      [
        'balcony-plants-view',
        'balcony',
        'Planted balcony looking over the city',
        ['lighting:natural-light', 'theme:low-maintenance'],
      ],
      [
        'renovation-window-wall',
        'other',
        'Window wall during renovation',
        ['theme:budget-conscious'],
      ],
    ] as const
  ).map(([name, room, caption, tags]) => [name, { name, room, caption, tags }]),
);

export interface SampleProject {
  title: string;
  room: SampleRoom;
  year: number;
  description: string;
  /** Style slugs from seed 010 (at most 2). Styles are draft until the founder activates them. */
  styles: readonly string[];
  /** Locality slug from seed 003. */
  locality: string;
  /** 3 to 5 photo names; the first is the cover. */
  photos: readonly string[];
}

export interface SampleProfessional {
  /** Always `sample-...`: also the idempotency key. */
  slug: string;
  displayName: string;
  businessName: string;
  /** Category slug from seed 003. */
  category: string;
  headline: string;
  bio: string;
  years: number;
  teamSize: number;
  localities: readonly string[];
  cover: string;
  projects: readonly SampleProject[];
}

export const SAMPLE_PROFESSIONALS: readonly SampleProfessional[] = [
  {
    slug: 'sample-kavya-malhotra',
    displayName: 'Kavya Malhotra',
    businessName: 'Malhotra Interiors Studio',
    category: 'interior-designers',
    headline: 'Warm, liveable homes for Gurugram families',
    bio: 'Sample profile for testing. Kavya plans full-home interiors from layout to styling, with a focus on warm woods, soft light and storage that disappears. She works with a small in-house team and trusted carpenters.',
    years: 11,
    teamSize: 6,
    localities: ['dlf-phase-4', 'sector-56', 'golf-course-road'],
    cover: 'living-panelled-cove',
    projects: [
      {
        title: 'Panelled living room, DLF Phase 4',
        room: 'living',
        year: 2025,
        description:
          'A three-bedroom apartment living room reworked around fluted panelling, a low sofa and cove lighting on a dimmer.',
        styles: ['warm-modern'],
        locality: 'dlf-phase-4',
        photos: [
          'living-panelled-cove',
          'living-evening-window',
          'dining-pendant-warm',
          'cane-chair-corner',
        ],
      },
      {
        title: 'Calm master bedroom, Sector 56',
        room: 'master_bedroom',
        year: 2024,
        description:
          'Oak veneer headboard wall, linen drapes and bedside pendants for a quiet, hotel-like bedroom.',
        styles: ['japandi', 'minimal'],
        locality: 'sector-56',
        photos: ['bedroom-panelled-headboard', 'reading-chair-panelling', 'bathroom-stone-walnut'],
      },
      {
        title: 'Terrace lounge, Golf Course Road',
        room: 'balcony',
        year: 2026,
        description:
          'An unused terrace turned into an outdoor lounge with limewashed arches and built-in seating.',
        styles: ['contemporary'],
        locality: 'golf-course-road',
        photos: ['terrace-arch-lounge', 'terrace-arch-olive', 'balcony-plants-view'],
      },
    ],
  },
  {
    slug: 'sample-arjun-mehra',
    displayName: 'Arjun Mehra',
    businessName: 'Mehra Design Co.',
    category: 'interior-designers',
    headline: 'Contemporary interiors with Indian craft',
    bio: 'Sample profile for testing. Arjun mixes modern layouts with cane, brass and hand-finished surfaces. Most of his projects are apartments in Sector 56 and Sushant Lok, delivered in eight to twelve weeks.',
    years: 8,
    teamSize: 4,
    localities: ['sector-56', 'sector-57', 'sushant-lok'],
    cover: 'living-evening-mandir',
    projects: [
      {
        title: 'Living room with mandir niche',
        room: 'living',
        year: 2025,
        description:
          'A family living room with a lit mandir niche, warm cove lighting and a deep sofa facing the window.',
        styles: ['modern-indian', 'warm-modern'],
        locality: 'sector-56',
        photos: [
          'living-evening-mandir',
          'cane-chair-corner',
          'textured-wall-stone',
          'dining-pendant-warm',
        ],
      },
      {
        title: 'Balcony garden, Sushant Lok',
        room: 'balcony',
        year: 2024,
        description:
          'Planters, a cane chair and a stone floor turn a narrow balcony into a morning reading spot.',
        styles: ['modern-indian'],
        locality: 'sushant-lok',
        photos: ['balcony-garden', 'balcony-plants-view', 'arch-window-tree'],
      },
    ],
  },
  {
    slug: 'sample-ritu-kapoor',
    displayName: 'Ritu Kapoor',
    businessName: 'Ritu Kapoor Interiors',
    category: 'interior-designers',
    headline: 'Quiet, minimal homes on Golf Course Extension',
    bio: 'Sample profile for testing. Ritu designs calm homes with limited palettes, hidden storage and natural textures. She handles design and site supervision with a team of five.',
    years: 14,
    teamSize: 5,
    localities: ['golf-course-extension', 'sector-65', 'sector-66'],
    cover: 'living-arch-serene',
    projects: [
      {
        title: 'Arched living room, Sector 65',
        room: 'living',
        year: 2025,
        description:
          'Soft arches, a limewashed wall and a low stone table keep this living room bright and uncluttered.',
        styles: ['minimal', 'japandi'],
        locality: 'sector-65',
        photos: ['living-arch-serene', 'arch-window-tree', 'living-wide-limewash'],
      },
      {
        title: 'Oak dining and kitchen',
        room: 'dining',
        year: 2024,
        description:
          'Open oak shelving, a long dining table and an island kitchen for a family that cooks together.',
        styles: ['minimal'],
        locality: 'golf-course-extension',
        photos: [
          'dining-wide-oak',
          'kitchen-wide-island',
          'dining-pendant-warm',
          'materials-shelf',
        ],
      },
    ],
  },
  {
    slug: 'sample-nikhil-bansal',
    displayName: 'Nikhil Bansal',
    businessName: 'Studio Bansal',
    category: 'interior-designers',
    headline: 'Small-space apartments that feel bigger',
    bio: 'Sample profile for testing. Nikhil specialises in compact two-bedroom apartments: built-in storage, light colours and furniture planned to the centimetre.',
    years: 6,
    teamSize: 3,
    localities: ['dlf-phase-2', 'dlf-phase-4', 'south-city'],
    cover: 'living-wide-limewash',
    projects: [
      {
        title: 'Compact living and dining, DLF Phase 4',
        room: 'living',
        year: 2026,
        description:
          'A 900 sq ft apartment opened up with a limewashed palette, a slim sofa and a dining nook by the window.',
        styles: ['contemporary', 'minimal'],
        locality: 'dlf-phase-4',
        photos: ['living-wide-limewash', 'dining-wide-oak', 'cane-chair-corner'],
      },
      {
        title: 'Study corner, South City',
        room: 'study',
        year: 2025,
        description:
          'A reading and work corner built against fluted panelling, with a lamp and a single armchair.',
        styles: ['warm-modern'],
        locality: 'south-city',
        photos: ['reading-chair-panelling', 'materials-shelf', 'living-evening-window'],
      },
    ],
  },
  {
    slug: 'sample-suresh-kumar',
    displayName: 'Suresh Kumar',
    businessName: 'Suresh Woodcraft',
    category: 'carpenters',
    headline: 'Wardrobes, panelling and custom furniture',
    bio: 'Sample profile for testing. Suresh and his team build wardrobes, wall panelling, beds and TV units on site, in solid wood, veneer or laminate. Nineteen years of joinery across DLF.',
    years: 19,
    teamSize: 7,
    localities: ['dlf-phase-4', 'dlf-phase-3'],
    cover: 'carpenter-at-work',
    projects: [
      {
        title: 'Fluted oak wall panelling',
        room: 'living',
        year: 2025,
        description:
          'Floor-to-ceiling fluted panelling in oak veneer with a concealed cove light channel.',
        styles: ['warm-modern'],
        locality: 'dlf-phase-4',
        photos: [
          'living-panelled-cove',
          'carpenter-joinery-detail',
          'carpenter-at-work',
          'reading-chair-panelling',
        ],
      },
      {
        title: 'Headboard wall and bed, DLF Phase 3',
        room: 'master_bedroom',
        year: 2024,
        description:
          'A full-width panelled headboard with matching bedside shelves, finished in matt lacquer.',
        styles: ['japandi'],
        locality: 'dlf-phase-3',
        photos: ['bedroom-panelled-headboard', 'materials-shelf', 'renovation-in-progress'],
      },
    ],
  },
  {
    slug: 'sample-mohammed-irfan',
    displayName: 'Mohammed Irfan',
    businessName: 'Irfan Furniture Works',
    category: 'carpenters',
    headline: 'Modular kitchens and dining furniture',
    bio: 'Sample profile for testing. Irfan makes modular kitchens, dining tables and storage units in his Sector 54 workshop and installs them across Gurugram.',
    years: 15,
    teamSize: 6,
    localities: ['sector-56', 'sector-54', 'sohna-road'],
    cover: 'kitchen-olive-modular',
    projects: [
      {
        title: 'Olive modular kitchen, Sector 56',
        room: 'kitchen',
        year: 2025,
        description:
          'Handleless olive shutters, tall pantry units and a quartz counter for a busy family kitchen.',
        styles: ['contemporary'],
        locality: 'sector-56',
        photos: ['kitchen-olive-modular', 'kitchen-wide-island', 'carpenter-joinery-detail'],
      },
      {
        title: 'Oak dining set and crockery unit',
        room: 'dining',
        year: 2024,
        description:
          'A six-seater oak table with matching chairs and an open crockery unit along the wall.',
        styles: ['warm-modern'],
        locality: 'sector-54',
        photos: ['dining-wide-oak', 'dining-pendant-warm', 'carpenter-at-work', 'materials-shelf'],
      },
    ],
  },
  {
    slug: 'sample-harpreet-singh',
    displayName: 'Harpreet Singh',
    businessName: 'HS Modular and Joinery',
    category: 'carpenters',
    headline: 'Built-in storage for new apartments',
    bio: 'Sample profile for testing. Harpreet fits out new apartments in Palam Vihar and New Gurugram with wardrobes, shoe cabinets and study units.',
    years: 12,
    teamSize: 5,
    localities: ['palam-vihar', 'sector-82'],
    cover: 'carpenter-joinery-detail',
    projects: [
      {
        title: 'Study wall with storage, Sector 82',
        room: 'study',
        year: 2026,
        description: 'Panelled study wall with closed storage below and an open reading niche.',
        styles: ['minimal'],
        locality: 'sector-82',
        photos: ['reading-chair-panelling', 'carpenter-joinery-detail', 'materials-shelf'],
      },
      {
        title: 'Full-home joinery, Palam Vihar',
        room: 'other',
        year: 2025,
        description:
          'Wardrobes, kitchen shutters and a TV wall for a new three-bedroom flat, built in eight weeks.',
        styles: ['contemporary'],
        locality: 'palam-vihar',
        photos: [
          'renovation-in-progress',
          'kitchen-olive-modular',
          'carpenter-at-work',
          'bedroom-panelled-headboard',
        ],
      },
    ],
  },
  {
    slug: 'sample-vikram-yadav',
    displayName: 'Vikram Yadav',
    businessName: 'Yadav Build and Renovate',
    category: 'contractors',
    headline: 'Turnkey renovation, from civil to handover',
    bio: 'Sample profile for testing. Vikram runs full renovations: demolition, civil work, electrical, plumbing and finishing, with one site lead per project and weekly updates.',
    years: 17,
    teamSize: 12,
    localities: ['sector-49', 'sector-50', 'sohna-road'],
    cover: 'renovation-in-progress',
    projects: [
      {
        title: 'Full apartment renovation, Sector 50',
        room: 'living',
        year: 2025,
        description:
          'A 20-year-old apartment stripped back and rebuilt: new wiring, plumbing, flooring and joinery.',
        styles: ['contemporary'],
        locality: 'sector-50',
        photos: [
          'renovation-in-progress',
          'renovation-window-wall',
          'living-evening-mandir',
          'living-panelled-cove',
        ],
      },
      {
        title: 'Bathroom rebuild, Sohna Road',
        room: 'bathroom',
        year: 2024,
        description:
          'Waterproofing, new concealed plumbing and stone cladding in a master bathroom.',
        styles: ['minimal'],
        locality: 'sohna-road',
        photos: ['bathroom-stone-walnut', 'basin-stone-detail', 'contractor-on-site'],
      },
    ],
  },
  {
    slug: 'sample-deepak-chauhan',
    displayName: 'Deepak Chauhan',
    businessName: 'Chauhan Constructions',
    category: 'contractors',
    headline: 'Villa and floor renovations in DLF',
    bio: 'Sample profile for testing. Deepak manages builder-floor and villa renovations, including terraces, structural changes and approvals support.',
    years: 21,
    teamSize: 15,
    localities: ['dlf-phase-4', 'sector-43', 'golf-course-road'],
    cover: 'contractor-on-site',
    projects: [
      {
        title: 'Terrace rebuild, DLF Phase 4',
        room: 'balcony',
        year: 2025,
        description:
          'Waterproofed terrace with new arches, plaster and built-in seating on a builder floor.',
        styles: ['contemporary'],
        locality: 'dlf-phase-4',
        photos: ['terrace-arch-olive', 'terrace-arch-lounge', 'contractor-on-site'],
      },
      {
        title: 'Builder floor renovation, Sector 43',
        room: 'living',
        year: 2024,
        description: 'Layout changes, new windows and a full finish on a ground-floor home.',
        styles: ['warm-modern'],
        locality: 'sector-43',
        photos: [
          'renovation-window-wall',
          'living-arch-serene',
          'kitchen-wide-island',
          'renovation-in-progress',
        ],
      },
      {
        title: 'Kitchen and dining opening, Golf Course Road',
        room: 'kitchen',
        year: 2026,
        description:
          'A wall taken out between kitchen and dining, with a new beam and an island in its place.',
        styles: ['minimal'],
        locality: 'golf-course-road',
        photos: ['dining-wide-oak', 'kitchen-olive-modular', 'electrical-rewiring'],
      },
    ],
  },
  {
    slug: 'sample-rakesh-sharma',
    displayName: 'Rakesh Sharma',
    businessName: 'Sharma Electricals',
    category: 'electricians',
    headline: 'Rewiring, lighting and DB upgrades',
    bio: 'Sample profile for testing. Rakesh rewires older homes with concealed conduit, upgrades distribution boards and installs cove and pendant lighting.',
    years: 13,
    teamSize: 4,
    localities: ['sector-56', 'sector-45'],
    cover: 'electrical-rewiring',
    projects: [
      {
        title: 'Full rewiring, Sector 56',
        room: 'other',
        year: 2025,
        description:
          'Old surface wiring replaced with concealed copper wiring, a new DB and modular switches.',
        styles: [],
        locality: 'sector-56',
        photos: ['electrical-rewiring', 'renovation-window-wall', 'living-panelled-cove'],
      },
      {
        title: 'Living room lighting plan',
        room: 'living',
        year: 2024,
        description:
          'Cove lighting on two dimmer circuits, a pendant over the dining table and warm 2700K lamps throughout.',
        styles: ['warm-modern'],
        locality: 'sector-45',
        photos: ['living-evening-mandir', 'dining-pendant-warm', 'bathroom-stone-walnut'],
      },
    ],
  },
  {
    slug: 'sample-anil-verma',
    displayName: 'Anil Verma',
    businessName: 'Verma Wiring Solutions',
    category: 'electricians',
    headline: 'Safe wiring for DLF homes',
    bio: 'Sample profile for testing. Anil handles fault finding, earthing, new points and lighting upgrades, with a test report for every job.',
    years: 9,
    teamSize: 3,
    localities: ['dlf-phase-1', 'dlf-phase-4', 'sushant-lok'],
    cover: 'living-evening-window',
    projects: [
      {
        title: 'Cove and window lighting, DLF Phase 4',
        room: 'living',
        year: 2025,
        description: 'Concealed LED cove and a separate circuit for the window seat lamps.',
        styles: ['contemporary'],
        locality: 'dlf-phase-4',
        photos: ['living-evening-window', 'living-panelled-cove', 'electrical-rewiring'],
      },
      {
        title: 'Bedroom and bath lighting, Sushant Lok',
        room: 'master_bedroom',
        year: 2024,
        description:
          'Bedside reading lights, a dimmable ceiling cove and a mirror light in the bathroom.',
        styles: ['japandi'],
        locality: 'sushant-lok',
        photos: ['bedroom-panelled-headboard', 'bathroom-stone-walnut', 'reading-chair-panelling'],
      },
    ],
  },
  {
    slug: 'sample-ramesh-gupta',
    displayName: 'Ramesh Gupta',
    businessName: 'Gupta Plumbing Services',
    category: 'plumbers',
    headline: 'Bathrooms, kitchens and leak repairs',
    bio: 'Sample profile for testing. Ramesh fits concealed plumbing, wall-hung WCs, basins and kitchen sinks, and traces leaks without breaking more tile than needed.',
    years: 16,
    teamSize: 4,
    localities: ['sector-56', 'sector-57', 'south-city'],
    cover: 'bathroom-stone-walnut',
    projects: [
      {
        title: 'Master bathroom plumbing, Sector 56',
        room: 'bathroom',
        year: 2025,
        description:
          'Concealed diverter, rain shower, wall-hung WC and a stone basin with a wall mixer.',
        styles: ['minimal'],
        locality: 'sector-56',
        photos: ['bathroom-stone-walnut', 'basin-stone-detail', 'renovation-in-progress'],
      },
      {
        title: 'Kitchen sink and RO line',
        room: 'kitchen',
        year: 2024,
        description: 'New sink, pull-out mixer and a dedicated RO line in a modular kitchen.',
        styles: [],
        locality: 'south-city',
        photos: ['kitchen-olive-modular', 'kitchen-wide-island', 'renovation-window-wall'],
      },
    ],
  },
  {
    slug: 'sample-sunil-rawat',
    displayName: 'Sunil Rawat',
    businessName: 'Rawat Sanitary and Plumbing',
    category: 'plumbers',
    headline: 'Bathroom fittings and waterproofing',
    bio: 'Sample profile for testing. Sunil installs sanitaryware and fittings and handles waterproofing for bathrooms and balconies in Sector 65 and Sector 70.',
    years: 10,
    teamSize: 3,
    localities: ['sector-70', 'sector-65'],
    cover: 'basin-stone-detail',
    projects: [
      {
        title: 'Powder room basin, Sector 70',
        room: 'bathroom',
        year: 2025,
        description:
          'A vessel basin on a stone counter with a concealed wall mixer and new drainage.',
        styles: ['minimal'],
        locality: 'sector-70',
        photos: ['basin-stone-detail', 'bathroom-stone-walnut', 'textured-wall-stone'],
      },
      {
        title: 'Balcony waterproofing and drain',
        room: 'balcony',
        year: 2024,
        description:
          'Balcony floor waterproofed with a new slope and drain before planters went in.',
        styles: [],
        locality: 'sector-65',
        photos: ['balcony-plants-view', 'balcony-garden', 'contractor-on-site'],
      },
    ],
  },
  {
    slug: 'sample-manoj-prajapati',
    displayName: 'Manoj Prajapati',
    businessName: 'Prajapati Paints and Textures',
    category: 'painters',
    headline: 'Limewash, textures and fresh repaints',
    bio: 'Sample profile for testing. Manoj and his crew do full-home repaints, limewash, texture walls and wood polish, with furniture covered and floors protected.',
    years: 12,
    teamSize: 8,
    localities: ['dlf-phase-4', 'dlf-phase-5'],
    cover: 'textured-wall-stone',
    projects: [
      {
        title: 'Texture feature wall, DLF Phase 4',
        room: 'living',
        year: 2025,
        description: 'A hand-trowelled stone texture on the TV wall, sealed in a warm grey.',
        styles: ['contemporary'],
        locality: 'dlf-phase-4',
        photos: ['textured-wall-stone', 'living-arch-serene', 'cane-chair-corner'],
      },
      {
        title: 'Limewash living and terrace, DLF Phase 5',
        room: 'balcony',
        year: 2024,
        description:
          'Breathable limewash in a soft off-white across the living room and the terrace arches.',
        styles: ['minimal'],
        locality: 'dlf-phase-5',
        photos: [
          'terrace-arch-olive',
          'living-wide-limewash',
          'arch-window-tree',
          'terrace-arch-lounge',
        ],
      },
    ],
  },
  {
    slug: 'sample-farhan-qureshi',
    displayName: 'Farhan Qureshi',
    businessName: 'Qureshi Wall Finishes',
    category: 'painters',
    headline: 'Clean repaints and wood polish',
    bio: 'Sample profile for testing. Farhan handles apartment repaints, enamel on doors and grills, and PU polish on wooden panelling.',
    years: 7,
    teamSize: 5,
    localities: ['sector-56', 'nirvana-country', 'sector-49'],
    cover: 'living-arch-serene',
    projects: [
      {
        title: 'Two-bedroom repaint, Sector 56',
        room: 'living',
        year: 2025,
        description:
          'Full repaint in washable emulsion, with wall repairs and a warm white throughout.',
        styles: ['minimal'],
        locality: 'sector-56',
        photos: ['living-arch-serene', 'living-wide-limewash', 'renovation-window-wall'],
      },
      {
        title: 'Panelling polish, Nirvana Country',
        room: 'master_bedroom',
        year: 2024,
        description:
          'PU matt polish on panelling and a headboard wall, sanded back and refinished on site.',
        styles: ['warm-modern'],
        locality: 'nirvana-country',
        photos: ['bedroom-panelled-headboard', 'living-panelled-cove', 'carpenter-joinery-detail'],
      },
    ],
  },
];
