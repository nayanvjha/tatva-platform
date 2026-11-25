import {
  Activity,
  Compass,
  FileText,
  SlidersHorizontal,
  FileX,
  Flag,
  House,
  ImageIcon,
  LayoutGrid,
  Library,
  Lightbulb,
  PackageSearch,
  Scale,
  Receipt,
  MapPin,
  Palette,
  ShieldCheck,
  Sofa,
  Store,
  ToggleRight,
  Users,
  WandSparkles,
  type LucideIcon,
} from 'lucide-react';

export interface AdminNavItem {
  href: string;
  label: string;
  icon: LucideIcon;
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
export const ADMIN_NAV: AdminNavGroup[] = [
  {
    label: 'Waiting on us',
    items: [
      {
        href: '/',
        label: 'Today',
        icon: House,
        screen: 'ADM-02',
        phase: 'P14',
        roles: ['ops', 'support'],
      },
      {
        href: '/verifications',
        label: 'Verifications',
        icon: ShieldCheck,
        screen: 'ADM-03',
        phase: 'P7',
        roles: ['ops'],
      },
      {
        // Held images (MVP-D-064) as their own queue while every upload waits for staff (D-RW-04).
        href: '/images',
        label: 'Image review',
        icon: ImageIcon,
        screen: 'ADM-21',
        phase: 'P5',
        roles: ['ops', 'support'],
      },
      {
        // MB-6 (D-MB6-08): photos in Ideas, with exclusion and tag removal.
        href: '/ideas',
        label: 'Ideas',
        icon: Lightbulb,
        screen: 'ADM-21',
        phase: 'MB-6',
        roles: ['ops', 'support'],
      },
      {
        // MB-6 (21/07 section 9.3): takedown notices with their clocks.
        href: '/removal-requests',
        label: 'Removal requests',
        icon: FileX,
        screen: 'ADM-21',
        phase: 'MB-6',
        roles: ['ops', 'support'],
      },
      {
        href: '/reports',
        label: 'Reports',
        icon: Flag,
        screen: 'ADM-21',
        phase: 'P14',
        roles: ['ops', 'support'],
      },
      {
        // MB-8 T18 (prompt 09 section 9): AI runs with provenance, next to Reports. The API
        // allows Ops and Super admin only, so Support is not offered the entry.
        href: '/ai/runs',
        label: 'AI runs',
        icon: WandSparkles,
        screen: 'ADM-21',
        phase: 'MB-8',
        roles: ['ops'],
      },
      {
        // ARD 12 (prompt 12 E): eval runs and the blind A/B review, next to AI runs. Ops and Super
        // admin only, as the API.
        href: '/ai/eval',
        label: 'AI eval',
        icon: Scale,
        screen: 'ADM-21',
        phase: 'ARD-12',
        roles: ['ops'],
      },
      {
        // ARD 13 (prompt 13 E "Observability" 4): AI metrics computed from the runs. Ops and Super
        // admin, as the API.
        href: '/ai/metrics',
        label: 'AI metrics',
        icon: Activity,
        screen: 'ADM-21',
        phase: 'ARD-13',
        roles: ['ops'],
      },
      {
        // ARD 13: AI routes, providers, features and the cap. Ops read; Super admin saves.
        href: '/ai/settings',
        label: 'AI settings',
        icon: SlidersHorizontal,
        screen: 'ADM-21',
        phase: 'ARD-13',
        roles: ['ops'],
      },
      {
        // ARD 13: stored prompt versions; Super admin chooses the active one.
        href: '/ai/prompts',
        label: 'AI prompts',
        icon: FileText,
        screen: 'ADM-21',
        phase: 'ARD-13',
        roles: ['ops'],
      },
    ],
  },
  {
    label: 'Records',
    items: [
      {
        href: '/people',
        label: 'People',
        icon: Users,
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
        icon: LayoutGrid,
        screen: 'ADM-14',
        phase: 'P4',
        roles: ['ops', 'support'],
      },
      {
        href: '/areas',
        label: 'Areas',
        icon: MapPin,
        screen: 'ADM-15',
        phase: 'P4',
        roles: ['ops'],
      },
      {
        // MB-6: the styles list in the ADM-14 pattern (draft, publish, retire with a replacement).
        href: '/styles',
        label: 'Styles',
        icon: Palette,
        screen: 'ADM-14',
        phase: 'MB-6',
        roles: ['ops', 'support'],
      },
      {
        // TC-2 (TC2.4, D-TC-14): Studio designs, Add from Ideas and Studio categories.
        href: '/studio',
        label: 'Studio',
        icon: Sofa,
        screen: 'ADM-14',
        phase: 'TC-2',
        roles: ['ops', 'support'],
      },
      {
        // TC-3 (TC3.5, D-TC-55): the content library, lean (ADM-30 to ADM-32); Phase 12 completes it.
        href: '/studio/library',
        label: 'Library',
        icon: Library,
        screen: 'ADM-30',
        phase: 'TC-3',
        roles: ['ops', 'support'],
      },
      {
        // BF-092 / DS-032: the product catalogue (list, import, finishes); DS-066 completes it.
        href: '/studio/catalogue',
        label: 'Catalogue',
        icon: PackageSearch,
        screen: 'ADM-33',
        phase: 'DS-032',
        roles: ['ops', 'support'],
      },
      {
        // BF-131 / DS-058: rate cards (enter, publish by a second person, withdraw).
        href: '/studio/rate-cards',
        label: 'Rate cards',
        icon: Receipt,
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
        icon: ToggleRight,
        screen: 'EC-A-01',
        phase: 'EC-003',
        roles: ['ops', 'support'],
      },
      {
        // EC-004 (D-EC-06): supplier organisations, onboarded and verified by staff.
        href: '/suppliers',
        label: 'Suppliers',
        icon: Store,
        screen: 'EC-A-06',
        phase: 'EC-004',
        roles: ['ops', 'support'],
      },
      {
        // EC-015 (D-EC-1503): the Vastu rule table, read only.
        href: '/vastu',
        label: 'Vastu rules',
        icon: Compass,
        screen: 'EC-A-08',
        phase: 'EC-015',
        roles: ['ops', 'support'],
      },
      {
        // SI-008 (D-SI-16): the Spatial Intelligence calibration record. Super admin only (no
        // other role listed), since it gates the "professional assessment" wording.
        href: '/spatial',
        label: 'Spatial calibration',
        icon: Compass,
        screen: 'SI-A-01',
        phase: 'SI-008',
        roles: [],
      },
    ],
  },
];

/** Sections a role may use; the others are not rendered (06 §12.6), and the API still checks. */
export function navFor(role: 'ops' | 'support' | 'super_admin'): AdminNavGroup[] {
  return ADMIN_NAV.map((g) => ({
    ...g,
    items: g.items.filter(
      (i) => role === 'super_admin' || (i.roles as readonly string[]).includes(role),
    ),
  })).filter((g) => g.items.length > 0);
}

export function findNavItem(pathname: string): AdminNavItem | undefined {
  return ADMIN_NAV.flatMap((g) => g.items).find((i) => i.href === pathname);
}

/** The rail group a section belongs to; PageHeader shows it as the eyebrow (admin shell 31.2). */
export function groupFor(pathname: string): string | undefined {
  return ADMIN_NAV.find((g) => g.items.some((i) => i.href === pathname))?.label;
}
