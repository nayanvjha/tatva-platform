import { ntf14DedupeKey, ntf14PortfolioImageHeld, type SharedInAppCopy } from '@tatva/core';
import { refreshPortfolioCompleteness, withholdPortfolioImage, type SqlRunner } from '@tatva/db';
import type { TransactionSql } from 'postgres';

/** postgres.js transaction as the shared `SqlRunner` of `@tatva/db`. */
export function runnerOf(tx: TransactionSql): SqlRunner {
  return async (text, params) => await tx.unsafe(text, params as never[]);
}

/**
 * Locks the projects a file is attached to (non-deleted, ordered by id) before the file row is
 * updated: the API takes the project row first and the file row second, so the worker must too
 * (an attach running at the same moment then waits instead of deadlocking).
 */
export async function lockProjectsOfFile(tx: TransactionSql, fileId: string): Promise<void> {
  await tx`
    SELECT pp.id FROM portfolio_projects pp
    WHERE pp.deleted_at IS NULL
      AND pp.id IN (SELECT project_id FROM portfolio_images WHERE file_id = ${fileId})
    ORDER BY pp.id
    FOR UPDATE`;
}

export interface PortfolioHookOutcome {
  images: number;
  held: number;
  notified: number;
}

/** In-app row written by the worker, as `NotificationService.emit` writes it in the API. */
export async function emitInApp(
  tx: TransactionSql,
  input: { userId: string; copy: SharedInAppCopy; projectId: string; dedupeKey: string },
): Promise<boolean> {
  const rows = await tx`
    INSERT INTO notifications (user_id, event_code, event_group, priority, title, body, deep_link,
                               entity_type, entity_id, dedupe_key)
    VALUES (${input.userId}, ${input.copy.code}, ${input.copy.group}::notification_group,
            ${input.copy.priority}::notification_priority, ${input.copy.title}, ${input.copy.body},
            ${input.copy.deepLink}, 'portfolio_project', ${input.projectId}, ${input.dedupeKey})
    ON CONFLICT DO NOTHING
    RETURNING id`;
  return rows.length > 0;
}

/**
 * J-12 portfolio hook (P6-PLAN §6, addendum B4), in the same transaction as the file update,
 * for `purpose = portfolio` only. For every image of the file in a non-deleted project:
 * - flagged by a moderator: NTF-14 (dedupe `ntf14:{image_id}`), an automated hold action for P14
 *   (D-P10-24) and the shared hold rule
 *   (`withholdPortfolioImage`: a published project with no other ready image is held; a draft
 *   only withholds the image);
 * - approved or pending staff review: nothing beyond completeness. Pending is never held and
 *   never notified; it is simply not ready yet.
 * Then the owner's `portfolio_images` completeness item is recomputed with the SQL twin of the
 * API rule. Idempotent: dedupe keys and conditional updates.
 */
export async function runPortfolioHook(
  tx: TransactionSql,
  fileId: string,
  moderation: string,
): Promise<PortfolioHookOutcome> {
  const images = await tx<{ id: string; project_id: string }[]>`
    SELECT pi.id, pi.project_id FROM portfolio_images pi
    JOIN portfolio_projects pp ON pp.id = pi.project_id
    WHERE pi.file_id = ${fileId} AND pp.deleted_at IS NULL
    ORDER BY pi.project_id`;
  const outcome: PortfolioHookOutcome = { images: images.length, held: 0, notified: 0 };
  if (images.length === 0) return outcome;
  // An attach committed while this transaction waited on the file row: lock its project too.
  await lockProjectsOfFile(tx, fileId);
  const run = runnerOf(tx);
  const professionals = new Set<string>();
  for (const image of images) {
    if (moderation === 'flagged') {
      const result = await withholdPortfolioImage(run, image.id, { moveCover: false });
      if (!result) continue;
      professionals.add(result.professionalId);
      if (result.held) outcome.held += 1;
      const sent = await emitInApp(tx, {
        userId: result.ownerUserId,
        copy: ntf14PortfolioImageHeld(result.projectTitle, result.projectId),
        projectId: result.projectId,
        dedupeKey: ntf14DedupeKey(image.id),
      });
      if (sent) outcome.notified += 1;
      // The held image as an automated hold for P14's "Held images" filter (MVP-D-064,
      // D-P10-24); once per image while held.
      await tx`
        INSERT INTO moderation_actions (source, subject_user_id, target_type, target_id, action,
                                        reason_code)
        SELECT 'automated', ${result.ownerUserId}, 'portfolio_image', ${image.id}, 'hold', 'unsafe_image'
         WHERE NOT EXISTS (SELECT 1 FROM moderation_actions
                            WHERE target_type = 'portfolio_image' AND target_id = ${image.id}
                              AND action = 'hold' AND reason_code = 'unsafe_image')`;
    } else {
      const [owner] = await tx<{ professional_id: string }[]>`
        SELECT professional_id FROM portfolio_projects WHERE id = ${image.project_id}`;
      if (owner) professionals.add(owner.professional_id);
    }
  }
  for (const professionalId of professionals) {
    await refreshPortfolioCompleteness(run, professionalId);
  }
  return outcome;
}
