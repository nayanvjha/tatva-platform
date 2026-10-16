import type { AdminCategory, AdminLocality } from '@tatva/contracts';
import { byName, matches, pageOf, type Page } from './admin-list';

/**
 * The ADM-14 and ADM-15 list rules, pure so they can be tested: tab counts over the whole list,
 * then the tab, then the search, then the page. A list is "filtered" when a tab other than All or
 * a search is applied; an empty list with no filter is "before seeding" (the success tick).
 */
export interface ListModel<T, Tab extends string> {
  counts: Record<Tab, number>;
  page: Page<T>;
  filtered: boolean;
}

export const CATEGORY_TABS = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'draft', label: 'Draft' },
  { value: 'inactive', label: 'Inactive' },
] as const;
export type CategoryTab = (typeof CATEGORY_TABS)[number]['value'];

export function categoryTab(value: string | undefined): CategoryTab {
  return CATEGORY_TABS.some((t) => t.value === value) ? (value as CategoryTab) : 'all';
}

export function categoryList(
  rows: AdminCategory[],
  o: { tab: CategoryTab; q?: string; page?: number },
): ListModel<AdminCategory, CategoryTab> {
  const counts: Record<CategoryTab, number> = {
    all: rows.length,
    active: rows.filter((r) => r.status === 'active').length,
    draft: rows.filter((r) => r.status === 'draft').length,
    inactive: rows.filter((r) => r.status === 'inactive').length,
  };
  const shown = rows
    .filter((r) => o.tab === 'all' || r.status === o.tab)
    .filter((r) => matches([r.name, r.slug], o.q));
  return { counts, page: pageOf(shown, o.page), filtered: o.tab !== 'all' || Boolean(o.q) };
}

export const AREA_TABS = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'off', label: 'Off' },
] as const;
export type AreaTab = (typeof AREA_TABS)[number]['value'];

export function areaTab(value: string | undefined): AreaTab {
  return AREA_TABS.some((t) => t.value === value) ? (value as AreaTab) : 'all';
}

/** Localities A to Z with numbers in order ("Sector 56" before "Sector 56A"); search by name or pincode. */
export function areaList(
  rows: AdminLocality[],
  o: { tab: AreaTab; q?: string; page?: number },
): ListModel<AdminLocality, AreaTab> {
  const counts: Record<AreaTab, number> = {
    all: rows.length,
    active: rows.filter((r) => r.active).length,
    off: rows.filter((r) => !r.active).length,
  };
  const shown = [...rows]
    .sort(byName)
    .filter((r) => o.tab === 'all' || (o.tab === 'active' ? r.active : !r.active))
    .filter((r) => matches([r.name, r.pincode, r.slug], o.q));
  return { counts, page: pageOf(shown, o.page), filtered: o.tab !== 'all' || Boolean(o.q) };
}

/** "16 categories", "1 category". */
export const categoriesText = (n: number) => `${n} ${n === 1 ? 'category' : 'categories'}`;
/** "City: Gurugram · 26 localities" (the toolbar count on ADM-15). */
export const localitiesText = (n: number) =>
  `City: Gurugram · ${n} ${n === 1 ? 'locality' : 'localities'}`;

/** The Registration column and Select: "Council of Architecture" or "None". */
export const registrationLabel = (r: AdminCategory['requires_registration']) =>
  r === 'coa' ? 'Council of Architecture' : 'None';

/** Zones for the Select: the ones in use, A to Z. */
export function zonesOf(rows: AdminLocality[]): string[] {
  return [...new Set(rows.map((r) => r.zone).filter((z): z is string => Boolean(z)))].sort((a, b) =>
    a.localeCompare(b, 'en'),
  );
}
