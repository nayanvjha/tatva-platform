import type { RoomType } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';

/**
 * Labels and list rules for the Studio console (TC2.4, D-TC-14 and D-TC-19): three views on one
 * page, the design status tabs and the room words. Plain words only; staff never see enum
 * spellings.
 */

export const STUDIO_VIEWS = [
  { value: 'designs', label: 'Designs' },
  { value: 'add', label: 'Add from Ideas' },
  { value: 'categories', label: 'Categories' },
] as const;
export type StudioView = (typeof STUDIO_VIEWS)[number]['value'];
export const studioView = (v: string | undefined): StudioView =>
  STUDIO_VIEWS.some((x) => x.value === v) ? (v as StudioView) : 'designs';

export const DESIGN_TABS = [
  { value: 'all', label: 'All' },
  { value: 'draft', label: 'Draft' },
  { value: 'published', label: 'Published' },
  { value: 'hidden', label: 'Hidden' },
] as const;
export type DesignTab = (typeof DESIGN_TABS)[number]['value'];
export const designTab = (v: string | undefined): DesignTab =>
  DESIGN_TABS.some((x) => x.value === v) ? (v as DesignTab) : 'all';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const designsText = (n: number) => plural(n, 'design', 'designs');
export const categoriesText = (n: number) => plural(n, 'category', 'categories');

export const roomText = (room: RoomType | null) => (room ? ROOM_LABEL[room] : 'Not set');
export const roomsText = (rooms: readonly RoomType[]) =>
  rooms.length ? rooms.map((r) => ROOM_LABEL[r]).join(', ') : 'Any room';

/** The rooms a category can be tied to, in the order the pickers show them. */
export const ROOM_CHOICES = Object.keys(ROOM_LABEL) as RoomType[];

/** Server answers the Studio dialogs turn into a line (never the raw code). */
export const STUDIO_LINES = {
  designExists: 'This photo already has a design. Find it on the Designs tab.',
  notEligible: 'This photo has left Ideas, so it cannot be published.',
  categoryNotActive: 'Publish the category first. A retired category takes no designs.',
  categoryExists: 'Another category uses this slug. Choose another.',
  slugFormat: 'Use lowercase letters and numbers joined by hyphens.',
  inUse: 'Hide or move its published designs first.',
  renameLocked: 'Only a Super admin renames a published category.',
} as const;
