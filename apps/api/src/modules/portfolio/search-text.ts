import { normaliseSearchText } from '@tatva/contracts';
import { ROOM_LABEL, findPhoneNumbers } from '@tatva/core';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../common/database/transaction';

/**
 * `portfolio_projects.search_text` (MB-4, prompt 05 section 8.4): the words MB-5 search matches
 * with trigrams. Title, description, category and service names, locality name, style names, the
 * room labels of the project and its photos, and captions. Never personal data: phone numbers
 * (P9 detector), any run of six or more digits and anything shaped like an email or a handle are
 * removed before the text is stored (prompt 05 section 10).
 */
export function composeSearchText(parts: readonly (string | null | undefined)[]): string {
  const joined = parts.filter((p): p is string => !!p && p.trim().length > 0).join(' ');
  return normaliseSearchText(stripPersonal(joined)).slice(0, 4000);
}

/** Removes phone numbers, long digit runs and `@` tokens; keeps every other word. */
export function stripPersonal(text: string): string {
  let out = text;
  for (const m of [...findPhoneNumbers(out)].reverse()) {
    out = `${out.slice(0, m.start)} ${out.slice(m.end)}`;
  }
  return out
    .replace(/\S*@\S*/g, ' ')
    .replace(/[0-9][0-9\s.-]{4,}[0-9]/g, (run) =>
      /[0-9]{6,}/.test(run.replace(/\D/g, '')) ? ' ' : run,
    )
    .replace(/[0-9]{6,}/g, ' ');
}

type Row = Record<string, unknown>;

/** Recomputes and stores the project's search text inside the caller's transaction. */
export async function refreshSearchText(tx: Tx, projectId: string): Promise<void> {
  const rows = (await tx.execute(sql`
    SELECT pp.title, pp.description, pp.room_type::text AS room_type,
           c.name AS category, l.name AS locality,
           (SELECT array_agg(s.name ORDER BY s.name) FROM services s WHERE s.id = ANY (pp.service_ids)) AS services,
           (SELECT array_agg(st.name ORDER BY st.name) FROM portfolio_project_styles ps
              JOIN styles st ON st.id = ps.style_id WHERE ps.project_id = pp.id) AS styles,
           (SELECT array_agg(pi.room_type::text) FROM portfolio_images pi
             WHERE pi.project_id = pp.id AND pi.room_type IS NOT NULL) AS image_rooms,
           (SELECT array_agg(pi.caption ORDER BY pi.sort_order) FROM portfolio_images pi
             WHERE pi.project_id = pp.id AND pi.caption IS NOT NULL) AS captions
      FROM portfolio_projects pp
      JOIN categories c ON c.id = pp.category_id
      LEFT JOIN localities l ON l.id = pp.locality_id
     WHERE pp.id = ${projectId}`)) as unknown as Row[];
  const r = rows[0];
  if (!r) return;
  const list = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);
  const room = (k: unknown) =>
    typeof k === 'string' && k in ROOM_LABEL ? ROOM_LABEL[k as keyof typeof ROOM_LABEL] : null;
  const text = composeSearchText([
    r.title as string,
    r.description as string | null,
    r.category as string,
    ...list(r.services),
    r.locality as string | null,
    ...list(r.styles),
    room(r.room_type),
    ...list(r.image_rooms).map(room),
    ...list(r.captions),
  ]);
  await tx.execute(
    sql`UPDATE portfolio_projects SET search_text = ${text} WHERE id = ${projectId}`,
  );
}
