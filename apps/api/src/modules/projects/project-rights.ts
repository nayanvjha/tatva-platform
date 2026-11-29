import type { ProjectRightsSnapshot } from '@tatva/contracts';
import { sql } from 'drizzle-orm';
import type { Runner } from '../conversations/conversation-views';

/**
 * G-10 task 8 (03 section 5.2 rules 2 and 3): rights on use. `snapshotRights` copies a licensed
 * design's licence terms when an asset is made; `liveRights` re-checks the licence at the moment of
 * any later AI or export use. Both read the licence through `library_designs_eligible`, the one rule
 * for "may be shown now", so a withdrawn, expired or no-longer-displayable licence answers null.
 * Non-licensed designs (a professional's idea, an AI concept) carry no licence: `licensed` false.
 */
export interface RightsCheck {
  licensed: boolean;
  licence_id: string | null;
  rights: ProjectRightsSnapshot | null;
}

const iso = (v: string | Date | null) =>
  v === null ? null : new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');

export async function liveRights(
  runner: Runner,
  studioDesignId: string,
): Promise<RightsCheck | null> {
  const [d] = (await runner.execute(sql`
    SELECT source_kind::text AS source_kind FROM studio_designs WHERE id = ${studioDesignId}`)) as unknown as {
    source_kind: string;
  }[];
  if (!d) return null;
  if (d.source_kind !== 'licensed') return { licensed: false, licence_id: null, rights: null };
  const [r] = (await runner.execute(sql`
    SELECT l.id, l.licence_type, l.allowed_display, l.allowed_commercial, l.allowed_edit,
           l.allowed_ai_features, l.attribution_text, l.expires_at
      FROM library_designs_eligible e JOIN content_licences l ON l.id = e.licence_id
     WHERE e.design_id = ${studioDesignId}
     LIMIT 1`)) as unknown as {
    id: string;
    licence_type: string;
    allowed_display: boolean;
    allowed_commercial: boolean;
    allowed_edit: boolean;
    allowed_ai_features: boolean;
    attribution_text: string | null;
    expires_at: string | Date | null;
  }[];
  if (!r) return null;
  return {
    licensed: true,
    licence_id: r.id,
    rights: {
      licence_type: r.licence_type,
      allowed_display: r.allowed_display,
      allowed_commercial: r.allowed_commercial,
      allowed_edit: r.allowed_edit,
      allowed_ai_features: r.allowed_ai_features,
      attribution_text: r.attribution_text,
      expires_at: iso(r.expires_at),
    },
  };
}

/** Snapshot at creation: the same read, kept on the asset's provenance. */
export const snapshotRights = liveRights;

/**
 * The later-use check (AI edit or export, G-11 onward): the asset's design must still be usable now,
 * and for `ai` its live licence must allow AI features. Non-licensed designs pass.
 */
export async function mayUse(
  runner: Runner,
  studioDesignId: string,
  use: 'display' | 'ai' | 'export',
): Promise<boolean> {
  const live = await liveRights(runner, studioDesignId);
  if (!live) return false;
  if (!live.licensed) return true;
  if (use === 'ai') return live.rights!.allowed_ai_features;
  return live.rights!.allowed_display;
}
