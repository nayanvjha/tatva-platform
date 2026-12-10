import type { IconName } from '@tatva/icons/web';

export interface AdminNavItem {
  href: string;
  label: string;
  icon: IconName;
  /** Canonical screen id (01 scope screen register). */
  screen: string;
  /** Phase that builds the screen (TATVA_DEVELOPMENT_SPECIFICATION v1.1 §10). */
  phase: string;
  /** Staff roles that may open it (12 §6.1); super admin always may. */
  roles: readonly ('ops' | 'support')[];
}

export interface AdminNavGroup {
  label: string;
  items: AdminNavItem[];
}

/**
 * Admin console sections in the MVP (06 §12.6, scope §5.4) after the native cut set
 * (MVP-D-119): Data requests, Audit, Staff and Settings are CLI-only, Templates and
 * Analytics are not built, so they are not listed. From P3 the list is filtered by the
 * signed-in staff role; items a role cannot use are not rendered (never shown disabled).
 */
/** G-06: the Collections group's label; the group shows only while `design_collections_admin` is on. */
export const COLLECTIONS_GROUP = 'Collections';

export const ADMIN_NAV: AdminNavGroup[] = [
  {
    label: 'Waiting on us',
    items: [
      {
        href: '/',
        label: 'Today',
        icon: 'home',
        screen: 'ADM-02',
        phase: 'P14',
        roles: ['ops', 'support'],
      },
      {
        href: '/verifications',
        label: 'Verifications',
        icon: 'verified',
        screen: 'ADM-03',
        phase: 'P7',
        roles: ['ops'],
      },
      {
        // Held images (MVP-D-064) as their own queue while every upload waits for staff (D-RW-04).
        href: '/images',
        label: 'Image review',
        icon: 'image',
        screen: 'ADM-21',
        phase: 'P5',
        roles: ['ops', 'support'],
      },
      {
        // MB-6 (D-MB6-08): photos in Ideas, with exclusion and tag removal.
        href: '/ideas',
        label: 'Ideas',
        icon: 'suggestion',
        screen: 'ADM-21',
        phase: 'MB-6',
        roles: ['ops', 'support'],
      },
      {
        // MB-6 (21/07 section 9.3): takedown notices with their clocks.
        href: '/removal-requests',
        label: 'Removal requests',
        icon: 'file-missing',
        screen: 'ADM-21',
        phase: 'MB-6',
        roles: ['ops', 'support'],
      },
      {
        href: '/reports',
        label: 'Reports',
        icon: 'report',
        screen: 'ADM-21',
        phase: 'P14',
        roles: ['ops', 'support'],
      },
      {
        // MB-8 T18 (prompt 09 section 9): AI runs with provenance, next to Reports. The API
        // allows Ops and Super admin only, so Support is not offered the entry.
        href: '/ai/runs',
        label: 'Tatva AI runs',
        icon: 'ai',
        screen: 'ADM-21',
        phase: 'MB-8',
        roles: ['ops'],
      },
      {
        // ARD 12 (prompt 12 E): eval runs and the blind A/B review, next to AI runs. Ops and Super
        // admin only, as the API.
        href: '/ai/eval',
        label: 'Tatva AI eval',
        icon: 'checklist',
        screen: 'ADM-21',
        phase: 'ARD-12',
        roles: ['ops'],
      },
      {
        // Scenario 2 W1.02: the Tatva AI release scorecard against the benchmark home. Ops and
        // Super admin, as the API.
        href: '/ai/scorecard',
        label: 'Tatva AI scorecard',
        icon: 'checklist',
        screen: 'ADM-21',
        phase: 'S2-W1.02',
        roles: ['ops'],
      },
      {
        // ARD 13 (prompt 13 E "Observability" 4): AI metrics computed from the runs. Ops and Super
        // admin, as the API.
        href: '/ai/metrics',
        label: 'Tatva AI metrics',
        icon: 'ai',
        screen: 'ADM-21',
        phase: 'ARD-13',
        roles: ['ops'],
      },
      {
        // ARD 13: AI routes, providers, features and the cap. Ops read; Super admin saves.
        href: '/ai/settings',
        label: 'Tatva AI settings',
        icon: 'settings',
        screen: 'ADM-21',
        phase: 'ARD-13',
        roles: ['ops'],
      },
      {
        // ARD 13: stored prompt versions; Super admin chooses the active one.
        href: '/ai/prompts',
        label: 'Tatva AI prompts',
        icon: 'document',
        screen: 'ADM-21',
        phase: 'ARD-13',
        roles: ['ops'],
      },
      {
        // AI3-03: the Tatva AI rulebook; Ops drafts and tests, Super admin approves and activates.
        href: '/ai/rules',
        label: 'Tatva AI rulebook',
        icon: 'document',
        screen: 'ADM-21',
        phase: 'AI3-03',
        roles: ['ops'],
      },
      {
        // AI3-04: the knowledge Tatva AI workflows look up; Ops drafts and edits, Super admin activates.
        href: '/ai/knowledge',
        label: 'Tatva AI knowledge',
        icon: 'document',
        screen: 'ADM-21',
        phase: 'AI3-04',
        roles: ['ops'],
      },
    ],
  },
  {
    // G-06 (07_COLLECTIONS section 14): the Collections workspace. Support reads every page; the
    // API refuses Support's writes, and the pages draw no write control for Support.
    label: COLLECTIONS_GROUP,
    items: [
      {
        href: '/collections',
        label: 'Collections',
        icon: 'gallery',
        screen: 'ADM-C1',
        phase: 'G-06',
        roles: ['ops', 'support'],
      },
      {
        href: '/collections/taxonomy',
        label: 'Taxonomy',
        icon: 'layers',
        screen: 'ADM-C2',
        phase: 'G-06',
        roles: ['ops', 'support'],
      },
      {
        href: '/collections/ingestion',
        label: 'Ingestion',
        icon: 'file-upload',
        screen: 'ADM-C3',
        phase: 'G-06',
        roles: ['ops', 'support'],
      },
      {
        href: '/collections/tagging',
        label: 'Tagging',
        icon: 'checklist',
        screen: 'ADM-C4',
        phase: 'G-06',
        roles: ['ops', 'support'],
      },
      {
        href: '/collections/expiry',
        label: 'Expiry',
        icon: 'status-warning',
        screen: 'ADM-C5',
        phase: 'G-06',
        roles: ['ops', 'support'],
      },
    ],
  },
  {
    label: 'Records',
    items: [
      {
        href: '/people',
        label: 'People',
        icon: 'people',
        screen: 'ADM-04',
        phase: 'P14',
        roles: ['ops', 'support'],
      },
    ],
  },
  {
    label: 'Platform',
    items: [
      {
        href: '/categories',
        label: 'Categories',
        icon: 'view-grid',
        screen: 'ADM-14',
        phase: 'P4',
        roles: ['ops', 'support'],
      },
      {
        href: '/areas',
        label: 'Areas',
        icon: 'location',
        screen: 'ADM-15',
        phase: 'P4',
        roles: ['ops'],
      },
      {
        // MB-6: the styles list in the ADM-14 pattern (draft, publish, retire with a replacement).
        href: '/styles',
        label: 'Styles',
        icon: 'palette',
        screen: 'ADM-14',
        phase: 'MB-6',
        roles: ['ops', 'support'],
      },
      {
        // TC-2 (TC2.4, D-TC-14): Studio designs, Add from Ideas and Studio categories.
        href: '/studio',
        label: 'Studio',
        icon: 'room-living',
        screen: 'ADM-14',
        phase: 'TC-2',
        roles: ['ops', 'support'],
      },
      {
        // TC-3 (TC3.5, D-TC-55): the content library, lean (ADM-30 to ADM-32); Phase 12 completes it.
        href: '/studio/library',
        label: 'Library',
        icon: 'library',
        screen: 'ADM-30',
        phase: 'TC-3',
        roles: ['ops', 'support'],
      },
      {
        // BF-092 / DS-032: the product catalogue (list, import, finishes); DS-066 completes it.
        href: '/studio/catalogue',
        label: 'Catalogue',
        icon: 'product-search',
        screen: 'ADM-33',
        phase: 'DS-032',
        roles: ['ops', 'support'],
      },
      {
        // BF-131 / DS-058: rate cards (enter, publish by a second person, withdraw).
        href: '/studio/rate-cards',
        label: 'Rate cards',
        icon: 'estimate',
        screen: 'ADM-34',
        phase: 'DS-058',
        roles: ['ops', 'support'],
      },
    ],
  },
  {
    // EC-003 (spec 3.4): the Ecosystem group; catalogue, suppliers and the rest join it later.
    label: 'Ecosystem',
    items: [
      {
        href: '/features',
        label: 'Feature status',
        icon: 'toggle',
        screen: 'EC-A-01',
        phase: 'EC-003',
        roles: ['ops', 'support'],
      },
      {
        // EC-004 (D-EC-06): supplier organisations, onboarded and verified by staff.
        href: '/suppliers',
        label: 'Suppliers',
        icon: 'supplier',
        screen: 'EC-A-06',
        phase: 'EC-004',
        roles: ['ops', 'support'],
      },
      {
        // EC-015 (D-EC-1503): the Vastu rule table, read only.
        href: '/vastu',
        label: 'Vastu rules',
        icon: 'compass',
        screen: 'EC-A-08',
        phase: 'EC-015',
        roles: ['ops', 'support'],
      },
      {
        // SI-008 (D-SI-16): the Spatial Intelligence calibration record. Super admin only (no
        // other role listed), since it gates the "professional assessment" wording.
        href: '/spatial',
        label: 'Spatial calibration',
        icon: 'compass',
        screen: 'SI-A-01',
        phase: 'SI-008',
        roles: [],
      },
    ],
  },
  // G-25: the console reads and the credits pages (14_ADMIN sections 4, 9 and 11).
  {
    label: 'Tatva AI and media',
    items: [
      {
        href: '/ai/spend',
        label: 'Tatva AI spend',
        icon: 'score',
        screen: 'ADM-G25-1',
        phase: 'G-25',
        roles: ['ops'],
      },
      {
        href: '/ops/kpi',
        label: 'Weekly funnel',
        icon: 'score',
        screen: 'ADM-T34-1',
        phase: 'MVP-T34',
        roles: ['ops'],
      },
      {
        href: '/ops/queues',
        label: 'Queues',
        icon: 'layers',
        screen: 'ADM-G25-2',
        phase: 'G-25',
        roles: ['ops'],
      },
      // W0.03: jobs the backfill could not file under a home project, and the staff link.
      {
        href: '/projects/home-links',
        label: 'Jobs without a project',
        icon: 'checklist',
        screen: 'ADM-W003-1',
        phase: 'W0.03',
        roles: ['ops'],
      },
      // MVP-T17: every job with status, area and date filters (support reads it, as ADM-PR-01).
      {
        href: '/projects',
        label: 'Projects',
        icon: 'checklist',
        screen: 'ADM-T17-1',
        phase: 'MVP-T17',
        roles: ['ops', 'support'],
      },
      // W4.01: snags and issues past their due date on every job (read only; support reads it too).
      {
        href: '/projects/overdue-issues',
        label: 'Overdue snags',
        icon: 'repair',
        screen: 'ADM-PR-02',
        phase: 'W4.01',
        roles: ['ops', 'support'],
      },
    ],
  },
  {
    label: 'People and money',
    items: [
      {
        href: '/credits',
        label: 'Credits',
        icon: 'checklist',
        screen: 'ADM-G25-3',
        phase: 'G-25',
        roles: ['ops'],
      },
      // Super admin only: the read is itself audited.
      {
        href: '/audit',
        label: 'Audit log',
        icon: 'file-missing',
        screen: 'ADM-G25-4',
        phase: 'G-25',
        roles: [],
      },
    ],
  },
];

/** Sections a role may use; the others are not rendered (06 §12.6), and the API still checks. */
export function navFor(
  role: 'ops' | 'support' | 'super_admin',
  switches: { collections?: boolean } = {},
): AdminNavGroup[] {
  return ADMIN_NAV.filter((g) => g.label !== COLLECTIONS_GROUP || switches.collections === true)
    .map((g) => ({
      ...g,
      items: g.items.filter(
        (i) => role === 'super_admin' || (i.roles as readonly string[]).includes(role),
      ),
    }))
    .filter((g) => g.items.length > 0);
}

export function findNavItem(pathname: string): AdminNavItem | undefined {
  return ADMIN_NAV.flatMap((g) => g.items).find((i) => i.href === pathname);
}

/** The rail group a section belongs to; PageHeader shows it as the eyebrow (admin shell 31.2). */
export function groupFor(pathname: string): string | undefined {
  return ADMIN_NAV.find((g) => g.items.some((i) => i.href === pathname))?.label;
}
