import {
  PutSiteMeasurements,
  SiteVisitDetail,
  SiteVisitSubmitted,
  type SiteMeasurement,
} from '@tatva/contracts';
import { MM_PER_FOOT, MM_PER_INCH, parseLength } from '@tatva/design';
import { File, Paths } from 'expo-file-system';
import { z } from 'zod';
import { api } from './api';

/**
 * BF-141 running DS-055 items 3 and 4: the professional's site visit on the phone. Measurements are
 * kept as a draft on the phone until sent, so weak site signal never loses work. Checked by the
 * founder's walk scripts only (`records/BF-141/walk-site-visit.md`); never a laptop simulator.
 * The server decides everything that matters: who may visit, the tolerance and what becomes "site
 * verified". Nothing here is AI.
 */

export interface DraftWall {
  element_id: string;
  measured_mm: number | null;
  note: string;
  /** Photo file ids already sent, and photos still waiting to upload (local uris). */
  photo_file_ids: string[];
  pending: string[];
}

export type VisitDraft = Record<string, DraftWall>;

/** A length typed in mm, or in feet and inches ("10' 6\"", "10 ft 6 in"). Null when unreadable. */
export function readLength(text: string, feet: boolean): number | null {
  const t = text.trim();
  if (!t) return null;
  if (!feet) {
    const n = Number(t.replace(/,/g, ''));
    return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
  }
  const m = /^(\d+(?:\.\d+)?)\s*(?:'|ft|feet)?\s*(?:(\d+(?:\.\d+)?)\s*(?:"|in|inches)?)?$/i.exec(t);
  if (m) {
    const mm = Number(m[1]) * MM_PER_FOOT + (m[2] ? Number(m[2]) * MM_PER_INCH : 0);
    return mm > 0 ? Math.round(mm) : null;
  }
  const parsed = parseLength(t);
  return parsed && parsed > 0 ? Math.round(parsed) : null;
}

/** "3 of 14 walls measured" (honest progress, DS-055 section 7). */
export function progressWords(draft: VisitDraft, walls: number): string {
  const done = Object.values(draft).filter((w) => w.measured_mm !== null).length;
  return `${done} of ${walls} wall${walls === 1 ? '' : 's'} measured`;
}

/** The difference shown after entry, and whether it is outside the tolerance. */
export function differenceOf(drawnMm: number, measuredMm: number, toleranceMm: number) {
  const diff = Math.round(measuredMm - drawnMm);
  return { diff, outside: Math.abs(diff) > toleranceMm };
}

/** The set the server is sent: measured walls only, with their sent photos. */
export function toMeasurements(draft: VisitDraft): SiteMeasurement[] {
  return Object.values(draft)
    .filter((w) => w.measured_mm !== null)
    .map((w) => ({
      element_id: w.element_id,
      measured_mm: w.measured_mm!,
      ...(w.note.trim() ? { note: w.note.trim() } : {}),
      photo_file_ids: w.photo_file_ids,
    }));
}

/** Why "Send" is not ready yet, or null (submit is disabled until every photo is sent). */
export function sendBlocker(draft: VisitDraft, minPhotos: number): string | null {
  const measured = Object.values(draft).filter((w) => w.measured_mm !== null);
  if (!measured.length) return 'Measure at least one wall first.';
  if (measured.some((w) => w.pending.length)) return 'Some photos are still waiting to upload.';
  if (measured.some((w) => w.photo_file_ids.length < minPhotos))
    return `Each measured wall needs at least ${minPhotos} photo${minPhotos === 1 ? '' : 's'}.`;
  return null;
}

const DraftSchema = z.record(
  z.string(),
  z.object({
    element_id: z.string(),
    measured_mm: z.number().nullable(),
    note: z.string(),
    photo_file_ids: z.array(z.string()),
    pending: z.array(z.string()),
  }),
);

const draftFile = (visitId: string) =>
  new File(Paths.document, `site-visit-${visitId.replace(/[^a-z0-9-]/gi, '_').slice(0, 60)}.json`);

export const visitDrafts = {
  async read(visitId: string): Promise<VisitDraft> {
    try {
      const f = draftFile(visitId);
      if (!f.exists) return {};
      const parsed = DraftSchema.safeParse(JSON.parse(await f.text()));
      return parsed.success ? parsed.data : {};
    } catch {
      return {};
    }
  },
  write(visitId: string, draft: VisitDraft): void {
    try {
      const f = draftFile(visitId);
      if (!f.exists) f.create();
      f.write(JSON.stringify(draft));
    } catch {
      // A lost draft is an inconvenience; the sent measurements are on the server.
    }
  },
  clear(visitId: string): void {
    try {
      const f = draftFile(visitId);
      if (f.exists) f.delete();
    } catch {
      // Nothing to clear.
    }
  },
};

export const siteVisitApi = {
  detail: (visitId: string) =>
    api.request(`/site-visits/${encodeURIComponent(visitId)}`, { schema: SiteVisitDetail }),
  save: (visitId: string, draft: VisitDraft) =>
    api.request(`/site-visits/${encodeURIComponent(visitId)}/measurements`, {
      method: 'PUT',
      body: PutSiteMeasurements.parse({ measurements: toMeasurements(draft) }),
      schema: SiteVisitDetail,
    }),
  submit: (visitId: string) =>
    api.request(`/site-visits/${encodeURIComponent(visitId)}/submit`, {
      method: 'POST',
      body: { confirm: true },
      schema: SiteVisitSubmitted,
    }),
};
