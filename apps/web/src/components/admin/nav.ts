import { Flag, House, LayoutGrid, MapPin, ShieldCheck, Users, type LucideIcon } from 'lucide-react';

export interface AdminNavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Canonical screen id (01 scope screen register). */
  screen: string;
  /** Phase that builds the screen (TATVA_DEVELOPMENT_SPECIFICATION v1.1 §10). */
  phase: string;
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
      { href: '/', label: 'Today', icon: House, screen: 'ADM-02', phase: 'P14' },
      {
        href: '/verifications',
        label: 'Verifications',
        icon: ShieldCheck,
        screen: 'ADM-03',
        phase: 'P7',
      },
      { href: '/reports', label: 'Reports', icon: Flag, screen: 'ADM-21', phase: 'P14' },
    ],
  },
  {
    label: 'Records',
    items: [{ href: '/people', label: 'People', icon: Users, screen: 'ADM-04', phase: 'P14' }],
  },
  {
    label: 'Platform',
    items: [
      { href: '/categories', label: 'Categories', icon: LayoutGrid, screen: 'ADM-14', phase: 'P4' },
      { href: '/areas', label: 'Areas', icon: MapPin, screen: 'ADM-15', phase: 'P4' },
    ],
  },
];

export function findNavItem(pathname: string): AdminNavItem | undefined {
  return ADMIN_NAV.flatMap((g) => g.items).find((i) => i.href === pathname);
}
