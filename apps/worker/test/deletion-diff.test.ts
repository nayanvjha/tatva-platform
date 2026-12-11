import { randomUUID } from 'node:crypto';
import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runDeletion } from '../src/jobs/deletion';

/**
 * The deletion diff (Track C Part 14, TC14.4 item 11; D-TC-111, risk R16). Finds every column that
 * points at a person (a foreign key to `users`, or a column named `user_id` or `*_user_id`), seeds one
 * member with at least one row in every one of them, runs J-10 and asserts that no row still points
 * at the erased member except the keep list below, each with its reason (07 section 9.1 KEEP). A new
 * user-linked table fails the coverage case until it is seeded here and either erased by J-10 or
 * kept with a reason. `audit_log` holds the person as an entity id, not a column of this kind, and is
 * append-only by design (ADMIN-021). Member export is not applicable (no export builder, D-TC-99).
 */

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;

/** What stays after erasure, and why. Each kept row is also checked for personal text below. */
const KEEP: Record<string, string> = {
  'professionals.user_id':
    'the tombstone row "Former member" keeps id and category (07 section 3.5.2)',
  'consents.user_id': 'proof of consent (07 section 9.1 KEEP)',
  'data_requests.user_id': 'the completed deletion request itself',
  'files.owner_user_id':
    'rows marked deleted for J-15, which removes objects and rows; message attachments stay with the conversation (FND-DEL-3)',
  'file_tags.created_by': 'goes with its file when J-15 removes it (the file is marked deleted)',
  'messages.sender_user_id':
    'messages stay for the other person, shown as a former member (MSG-014)',
  'conversations.homeowner_user_id':
    'closed with a member_left line, kept for the other person (D-P9-23)',
  'reports.reporter_user_id': 'reports are kept without the note (07 section 9.1 KEEP, D-P10-31)',
  'reports.subject_user_id': 'reports about the person are kept for safety (D-P10-31)',
  'moderation_actions.subject_user_id': 'the staff and automated record of a decision is kept',
  // PR-1 (D-PR1-14): the project record is kept for the other side.
  'projects.homeowner_user_id': 'record kept for the other side, shown as Former member (D-PR1-14)',
  'projects.created_by_user_id':
    'record kept for the homeowner when the professional is erased, cancelled as account_closed (D-PR1-14)',
  'project_estimates.decided_by_user_id':
    'history of what was agreed, kept with the record (D-PR1-14)',
  'project_events.actor_user_id': 'history of what was agreed, kept with the record (D-PR1-14)',
  // BF-140 / DS-059 item 13: a version the person saved as an editor on someone else's plan is that
  // plan's history (append-only, RESTRICT); it carries no text of theirs and reads "Former member".
  'home_plan_versions.created_by':
    "versions saved as an editor on another member's plan stay as that plan's history (DS-059)",
  // Scenario 2 W0.04 (0093): the approvals record is append-only; the row stays and its name
  // snapshot becomes the fixed former-member wording.
  'approvals.approver_user_id':
    'the approvals record is append-only; the name snapshot reads Former Tatva member (W0.04)',
  // Scenario 2 W4.01 (0119): snag rows stay for the other side of the job, the erased person shown
  // as Former member (33/03 section 4, D-PR-19); their photos go with their files.
  'project_issues.raised_by_user_id':
    'snag kept for the other side, shown as Former member (W4.01)',
  'project_issues.owner_user_id': 'snag kept for the other side, shown as Former member (W4.01)',
  'project_issues.fixed_by_user_id': 'snag kept for the other side, shown as Former member (W4.01)',
  'project_issues.accepted_by_user_id':
    'snag kept for the other side, shown as Former member (W4.01)',
};

async function userColumns(): Promise<string[]> {
  const fks = await temp.sql<{ col: string }[]>`
    SELECT c.conrelid::regclass::text || '.' || a.attname AS col
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
     WHERE c.contype = 'f' AND c.confrelid = 'users'::regclass`;
  const named = await temp.sql<{ col: string }[]>`
    SELECT c.table_name || '.' || c.column_name AS col
      FROM information_schema.columns c
      JOIN information_schema.tables t USING (table_schema, table_name)
     WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
       AND c.column_name ~ '(^|_)user_id$'`;
  return [...new Set([...fks, ...named].map((r) => r.col))].sort();
}

async function countsFor(userId: string, columns: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const col of columns) {
    const [table, column] = col.split('.') as [string, string];
    const [row] = await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ${temp.sql(table)} WHERE ${temp.sql(column)} = ${userId}`;
    out[col] = row!.n;
  }
  return out;
}

const hex64 = () => randomUUID().replace(/-/g, '').repeat(2);

async function user(phone: string, name: string, status = 'active'): Promise<string> {
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES (${phone}, ${name}, ${status}::user_status, 'homeowner') RETURNING id`;
  return u!.id;
}

async function professional(userId: string, slug: string, name: string): Promise<string> {
  const [category] = await temp.sql<{ id: string }[]>`
    SELECT id FROM categories WHERE slug = 'painters'`;
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO professionals (user_id, slug, display_name, business_name, bio, primary_category_id)
    VALUES (${userId}, ${slug}, ${name}, ${`${name} Works`}, 'Paint work', ${category!.id})
    RETURNING id`;
  return p!.id;
}

let erased: string;
let other: string;
let columns: string[];
let before: Record<string, number>;

/** One member with a row in every user-linked column, plus rows of others that point at them. */
async function seedEverything(): Promise<void> {
  const sql = temp.sql;
  erased = await user('+919800000031', 'Asha Rao', 'deletion_pending');
  other = await user('+919800000032', 'Neha Jain');
  const otherPro = await professional(
    await user('+919800000033', 'Ravi Kumar'),
    'ravi-kumar-tc14',
    'Ravi Kumar',
  );
  const myPro = await professional(erased, 'asha-rao-tc14', 'Asha Rao');
  const [notice] = await sql<{ id: string }[]>`SELECT id FROM legal_notices LIMIT 1`;
  const [locality] = await sql<{ id: string }[]>`SELECT id FROM localities LIMIT 1`;
  const [tag] = await sql<{ id: string }[]>`SELECT id FROM tags LIMIT 1`;

  await sql`INSERT INTO user_roles (user_id, role) VALUES (${erased}, 'homeowner'), (${erased}, 'professional')`;
  await sql`INSERT INTO sessions (user_id, token_hash, expires_at)
            VALUES (${erased}, ${hex64()}, now() + interval '30 days')`;
  await sql`INSERT INTO otp_challenges (user_id, phone_hash, code_hash, expires_at)
            VALUES (${erased}, ${hex64()}, ${hex64()}, now() + interval '5 minutes')`;
  await sql`INSERT INTO idempotency_keys (user_id, scope, key, request_hash)
            VALUES (${erased}, 'POST /boards', ${randomUUID()}, ${hex64()})`;
  await sql`INSERT INTO devices (user_id, installation_id, platform, app_version)
            VALUES (${erased}, 'install-tc14-diff', 'android', '0.3.0')`;
  await sql`INSERT INTO consents (user_id, notice_id, purposes, action)
            VALUES (${erased}, ${notice!.id}, '{core}', 'given')`;
  await sql`INSERT INTO notification_preferences (user_id, event_group, channel, enabled)
            VALUES (${erased}, 'updates', 'push', false)`;
  await sql`INSERT INTO notifications (user_id, event_code, event_group, title)
            VALUES (${erased}, 'NTF-37', 'security', 'Your account will be deleted')`;
  // W4.05: a verified notice address and a queued email row; erasure clears the address and the
  // row goes with its notice, so nothing can be mailed to the person afterwards.
  await sql`UPDATE users SET email = 'erased-member@example.test', email_verified_at = now()
             WHERE id = ${erased}`;
  await sql`
    WITH n AS (
      INSERT INTO notifications (user_id, event_code, event_group, title)
      VALUES (${erased}, 'NTF-72', 'messages', 'An estimate was updated') RETURNING id)
    INSERT INTO notification_deliveries (notification_id, channel, template_version, status, next_attempt_at)
    SELECT id, 'email', 1, 'queued', now() + interval '1 hour' FROM n`;
  // W4.06: a queued SMS row to the account phone; erasure clears the phone and the row goes with
  // its notice, so no SMS can reach the person afterwards.
  await sql`
    WITH n AS (
      INSERT INTO notifications (user_id, event_code, event_group, title)
      VALUES (${erased}, 'NTF-99', 'messages', 'Handover was requested') RETURNING id)
    INSERT INTO notification_deliveries (notification_id, channel, template_version, status, next_attempt_at)
    SELECT id, 'sms', 1, 'queued', now() + interval '15 minutes' FROM n`;
  await sql`INSERT INTO notifications (user_id, actor_user_id, event_code, event_group, title)
            VALUES (${other}, ${erased}, 'NTF-10', 'messages', 'A new message')`;
  await sql`INSERT INTO analytics_events (event_id, name, schema_version, source, actor_type, user_id, occurred_at)
            VALUES (gen_random_uuid(), 'otp_verified', 1, 'server', 'user', ${erased}, now())`;
  await sql`INSERT INTO homeowner_profiles (user_id, locality_id) VALUES (${erased}, ${locality!.id})`;
  await sql`INSERT INTO studio_hidden (user_id, item_kind, item_id) VALUES (${erased}, 'idea', gen_random_uuid())`;
  await sql`INSERT INTO user_interests (user_id, axis, key, source) VALUES (${erased}, 'room', 'kitchen', 'chosen')`;
  await sql`INSERT INTO studio_preferences (user_id, real_projects_only) VALUES (${erased}, true)`;

  const file = async (purpose: string) => {
    const [f] = await sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes)
      VALUES (${erased}, ${purpose}::file_purpose, ${`incoming/${randomUUID()}`}, 'image/jpeg', 10)
      RETURNING id`;
    return f!.id;
  };
  const cover = await file('cover');
  await file('message');
  await sql`INSERT INTO file_tags (file_id, tag_id, source, created_by)
            VALUES (${cover}, ${tag!.id}, 'professional', ${erased})`;
  // EC-007: a recently viewed Idea (any photo will do; the row is the person's, not the photo's).
  const [viewProject] = await sql<{ id: string }[]>`
    INSERT INTO portfolio_projects (professional_id, title, category_id)
    SELECT ${myPro}, 'Viewed room', primary_category_id FROM professionals WHERE id = ${myPro}
    RETURNING id`;
  const [viewImage] = await sql<{ id: string }[]>`
    INSERT INTO portfolio_images (project_id, file_id) VALUES (${viewProject!.id}, ${cover})
    RETURNING id`;
  await sql`INSERT INTO idea_views (user_id, portfolio_image_id) VALUES (${erased}, ${viewImage!.id})`;
  // G-07 (0072): a design view of the erased member (an idea design of the viewed photo).
  const [viewDesign] = await sql<{ id: string }[]>`
    INSERT INTO studio_designs (source_kind, portfolio_image_id, category_id, title, status, published_at)
    VALUES ('idea', ${viewImage!.id}, (SELECT id FROM studio_categories ORDER BY sort_order LIMIT 1), 'Viewed room', 'published', now())
    RETURNING id`;
  await sql`INSERT INTO design_views (design_id, viewer_key, user_id)
            VALUES (${viewDesign!.id}, ${`u:${erased}`}, ${erased})`;
  // EC-008: a saved room (photo set) of the erased member.
  await sql`INSERT INTO room_photo_sets (user_id) VALUES (${erased})`;

  // Conversations both ways: the erased member as homeowner, and as the professional.
  const [asHomeowner] = await sql<{ id: string }[]>`
    INSERT INTO conversations (homeowner_user_id, professional_id) VALUES (${erased}, ${otherPro})
    RETURNING id`;
  const [asProfessional] = await sql<{ id: string }[]>`
    INSERT INTO conversations (homeowner_user_id, professional_id) VALUES (${other}, ${myPro})
    RETURNING id`;
  // TB-11 (0037): the person's draft document in a conversation where they are the professional.
  await sql`INSERT INTO pro_documents (conversation_id, author_user_id, tool, title, body)
            VALUES (${asProfessional!.id}, ${erased}, 'client_update', 'Site update', '{"text":"Frames fixed."}')`;
  await sql`INSERT INTO messages (conversation_id, sender_user_id, kind, body, client_msg_id)
            VALUES (${asHomeowner!.id}, ${erased}, 'text', 'Thursday works.', ${randomUUID()})`;
  // PR-1 (0041): a project where the person is the homeowner and accepted its estimate, and one where they
  // are the professional who started it.
  const [ravi] = await sql<
    { user_id: string }[]
  >`SELECT user_id FROM professionals WHERE id = ${otherPro}`;
  const [hoProject] = await sql<{ id: string }[]>`
    INSERT INTO projects (conversation_id, homeowner_user_id, professional_id, title, status,
                          accepted_estimate_version, accepted_at, created_by_user_id)
    VALUES (${asHomeowner!.id}, ${erased}, ${otherPro}, 'Kitchen', 'active', 1, now(), ${ravi!.user_id})
    RETURNING id`;
  await sql`INSERT INTO project_estimates (project_id, version, status, sent_at, decided_at, decided_by_user_id)
            VALUES (${hoProject!.id}, 1, 'accepted', now(), now(), ${erased})`;
  await sql`INSERT INTO project_events (project_id, kind, actor_user_id)
            VALUES (${hoProject!.id}, 'estimate_accepted', ${erased})`;
  // Scenario 2 W4.04 (0116): a milestone on that job with the person's photo and a date move by them.
  const [hoMilestone] = await sql<{ id: string }[]>`
    INSERT INTO project_milestones (project_id, milestone_key, seq, title, planned_date, due_date,
                                    estimate_version)
    VALUES (${hoProject!.id}, ${randomUUID()}, 1, 'Carcass installed', '2026-12-12', '2026-12-20', 1)
    RETURNING id`;
  const [evidencePhoto] = await sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status)
    VALUES (${erased}, 'project_evidence', 'project-evidence/deletion-diff.jpg', 'image/jpeg', 1000, 'clean')
    RETURNING id`;
  await sql`INSERT INTO project_evidence (project_id, milestone_id, file_id, uploaded_by_user_id)
            VALUES (${hoProject!.id}, ${hoMilestone!.id}, ${evidencePhoto!.id}, ${erased})`;
  await sql`INSERT INTO project_milestone_date_changes (milestone_id, from_date, to_date, reason,
                                                        changed_by_user_id)
            VALUES (${hoMilestone!.id}, '2026-12-12', '2026-12-20', 'Site closed for a festival', ${erased})`;
  // Scenario 2 W4.01 (0119): a snag the person raised and accepted, with their photo, and an issue
  // they owned and fixed.
  const [hoSnag] = await sql<{ id: string }[]>`
    INSERT INTO project_issues (project_id, kind, title, severity, owner_user_id, raised_by_user_id,
                                due_date, status, started_at, fixed_at, fixed_by_user_id, accepted_at,
                                accepted_by_user_id)
    VALUES (${hoProject!.id}, 'snag', 'Shutter hinge loose', 'major', ${ravi!.user_id}, ${erased},
            '2026-12-20', 'accepted', now(), now(), ${ravi!.user_id}, now(), ${erased})
    RETURNING id`;
  const [snagPhoto] = await sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status)
    VALUES (${erased}, 'project_evidence', 'project-evidence/deletion-diff-snag.jpg', 'image/jpeg', 1000, 'clean')
    RETURNING id`;
  await sql`INSERT INTO project_evidence (project_id, issue_id, role, file_id, uploaded_by_user_id)
            VALUES (${hoProject!.id}, ${hoSnag!.id}, 'report', ${snagPhoto!.id}, ${erased})`;
  await sql`INSERT INTO project_issues (project_id, kind, title, severity, owner_user_id, raised_by_user_id,
                                        due_date, status, started_at, fixed_at, fixed_by_user_id)
            VALUES (${hoProject!.id}, 'issue', 'Choose grout colour', 'minor', ${erased}, ${ravi!.user_id},
                    '2026-12-22', 'fixed', now(), now(), ${erased})`;
  // Scenario 2 W4.02: the job the person runs as the professional is in handover (it is cancelled as
  // account_closed below, like a proposed or active one).
  // Scenario 2 W4.02 (0121): a handover pack the person asked for on that job, with its PDF.
  const [packFile] = await sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped,
                       moderation_status)
    VALUES (${erased}, 'project_export', 'exports/projects/deletion-diff.pdf', 'application/pdf', 3000,
            'clean', true, 'approved')
    RETURNING id`;
  await sql`INSERT INTO project_exports (project_id, requested_by_user_id, status, stage, file_id,
                                         content_hash, page_count, byte_size)
            VALUES (${hoProject!.id}, ${erased}, 'ready', 'ready', ${packFile!.id}, ${'a'.repeat(64)}, 2,
                    3000)`;
  const [proProject] = await sql<{ id: string }[]>`
    INSERT INTO projects (conversation_id, homeowner_user_id, professional_id, title, created_by_user_id,
                          status, accepted_estimate_version, accepted_at, handover_requested_at)
    VALUES (${asProfessional!.id}, ${other}, ${myPro}, 'Living room', ${erased}, 'handover', 1, now(), now())
    RETURNING id`;
  await sql`INSERT INTO project_events (project_id, kind, actor_user_id)
            VALUES (${proProject!.id}, 'project_proposed', ${erased})`;
  // Scenario 2 W4.03 (0123): a closed job the person ran as the professional in the same conversation,
  // with their photo and a date move by them (written while not yet closed: the conversation already
  // holds the open job above, so the row starts cancelled). It stays closed (never cancelled after close); the photo
  // goes and the mover is no longer named, which the closed-job freeze allows.
  const [closedJob] = await sql<{ id: string }[]>`
    INSERT INTO projects (conversation_id, homeowner_user_id, professional_id, title, created_by_user_id,
                          status, cancelled_at, accepted_estimate_version, accepted_at,
                          handover_requested_at)
    VALUES (${asProfessional!.id}, ${other}, ${myPro}, 'Bathroom', ${erased}, 'cancelled', now(), 1, now(),
            now())
    RETURNING id`;
  const [closedMilestone] = await sql<{ id: string }[]>`
    INSERT INTO project_milestones (project_id, milestone_key, seq, title, planned_date, due_date,
                                    estimate_version)
    VALUES (${closedJob!.id}, ${randomUUID()}, 1, 'Tiles laid', '2026-11-12', '2026-11-20', 1)
    RETURNING id`;
  const [closedPhoto] = await sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status)
    VALUES (${erased}, 'project_evidence', 'project-evidence/deletion-diff-closed.jpg', 'image/jpeg', 1000,
            'clean')
    RETURNING id`;
  await sql`INSERT INTO project_evidence (project_id, milestone_id, file_id, uploaded_by_user_id)
            VALUES (${closedJob!.id}, ${closedMilestone!.id}, ${closedPhoto!.id}, ${erased})`;
  await sql`INSERT INTO project_milestone_date_changes (milestone_id, from_date, to_date, reason,
                                                        changed_by_user_id)
            VALUES (${closedMilestone!.id}, '2026-11-12', '2026-11-20', 'Tiles arrived late', ${erased})`;
  await sql`UPDATE projects SET status = 'closed', closed_at = now(), cancelled_at = NULL
             WHERE id = ${closedJob!.id}`;

  await sql`INSERT INTO blocks (blocker_user_id, blocked_user_id) VALUES (${erased}, ${other}), (${other}, ${erased})`;
  await sql`INSERT INTO reports (reporter_user_id, target_type, target_id, reason, note)
            VALUES (${erased}, 'user', ${other}, 'spam', 'Kept sending links')`;
  await sql`INSERT INTO reports (reporter_user_id, subject_user_id, target_type, target_id, reason)
            VALUES (${other}, ${erased}, 'user', ${erased}, 'abuse')`;
  await sql`INSERT INTO moderation_actions (source, target_type, target_id, action, reason_code, subject_user_id)
            VALUES ('automated', 'user', ${erased}, 'hold', 'spam', ${erased})`;

  const [board] = await sql<{ id: string }[]>`
    INSERT INTO boards (owner_user_id, name) VALUES (${erased}, 'Kitchen ideas') RETURNING id`;
  await sql`INSERT INTO board_items (board_id, kind, note_text, added_by_user_id)
            VALUES (${board!.id}, 'note', 'Brass handles', ${erased})`;
  await sql`INSERT INTO board_shares (board_id, kind, conversation_id, created_by)
            VALUES (${board!.id}, 'conversation', ${asHomeowner!.id}, ${erased})`;
  await sql`INSERT INTO board_canvases (board_id, updated_by_user_id) VALUES (${board!.id}, ${erased})`;
  await sql`INSERT INTO board_exports (board_id, requested_by_user_id) VALUES (${board!.id}, ${erased})`;

  const [project] = await sql<{ id: string }[]>`
    INSERT INTO design_projects (owner_user_id, title, room_type) VALUES (${erased}, 'My kitchen', 'kitchen')
    RETURNING id`;
  await sql`INSERT INTO design_versions (project_id, version, scene, validation, errors, warnings, readiness, created_by)
            VALUES (${project!.id}, 1, '{}'::jsonb, '{}'::jsonb, 0, 0, 'concept_only', ${erased})`;
  // TB-9 (0036): removed with the project by cascade.
  await sql`INSERT INTO design_assistant_sessions (project_id, user_id, brief)
            VALUES (${project!.id}, ${erased}, '{}'::jsonb)`;
  // PS-1 (0039): the person's home plans go whole, versions by cascade.
  // BF-081 / DS-009 (0048): the person's home projects go after their plans.
  const [homeProject] = await sql<{ id: string }[]>`
    INSERT INTO home_projects (owner_user_id, name, requirements) VALUES (${erased}, 'My flat', '{}'::jsonb)
    RETURNING id`;
  const [plan] = await sql<{ id: string }[]>`
    INSERT INTO home_plans (owner_user_id, project_id, title, current_version)
    VALUES (${erased}, ${homeProject!.id}, 'My flat', 1) RETURNING id`;
  await sql`INSERT INTO home_plan_versions (plan_id, version, scene, findings, errors, warnings, status, created_by)
            VALUES (${plan!.id}, 1, '{}'::jsonb, '[]'::jsonb, 0, 0, 'user_edited', ${erased})`;
  // G-10 (0073): the person is an editor on another member's project and added an upload and a
  // board there; their own project has a member and a plan asset. J-10 removes every one of these.
  const [spineProject] = await sql<{ id: string }[]>`
    INSERT INTO home_projects (owner_user_id, name) VALUES (${other}, 'Their spine flat') RETURNING id`;
  await sql`INSERT INTO project_members (project_id, user_id, role, status, invited_by)
            VALUES (${spineProject!.id}, ${erased}, 'editor', 'active', ${other})`;
  await sql`INSERT INTO project_members (project_id, user_id, role, invited_by)
            VALUES (${homeProject!.id}, ${other}, 'viewer', ${erased})`;
  await sql`INSERT INTO project_assets (project_id, kind, file_id, source_kind, added_by)
            VALUES (${spineProject!.id}, 'file', ${cover}, 'upload', ${erased})`;
  await sql`INSERT INTO project_assets (project_id, kind, board_id, source_kind, added_by)
            VALUES (${spineProject!.id}, 'board', ${board!.id}, 'board', ${erased})`;
  await sql`INSERT INTO project_assets (project_id, kind, plan_id, source_kind, added_by)
            VALUES (${homeProject!.id}, 'plan_version', ${plan!.id}, 'plan', ${erased})`;
  // G-13 (0077): the person's own canvas (no project) with an element, and an element they made in
  // another member's canvas (it passes to that canvas's owner).
  const [myCanvas] = await sql<{ id: string }[]>`
    INSERT INTO canvas_documents (owner_user_id, title) VALUES (${erased}, 'My canvas') RETURNING id`;
  await sql`INSERT INTO canvas_elements (document_id, type, z, x, y, w, h, created_by)
            VALUES (${myCanvas!.id}, 'shape', 1, 0, 0, 10, 10, ${erased})`;
  const [theirCanvas] = await sql<{ id: string }[]>`
    INSERT INTO canvas_documents (owner_user_id, title) VALUES (${other}, 'Their canvas') RETURNING id`;
  await sql`INSERT INTO canvas_elements (document_id, type, z, x, y, w, h, created_by)
            VALUES (${theirCanvas!.id}, 'sticky', 1, 0, 0, 10, 10, ${erased})`;
  // G-15 (0080): on the other member's canvas, a thread they started and resolved, a comment, a read
  // marker, a version they saved, a share link they made (as a former owner) and an export.
  const [canvasThread] = await sql<{ id: string }[]>`
    INSERT INTO canvas_threads (document_id, made_on_version, anchor_kind, x, y, created_by, resolved_at, resolved_by)
    VALUES (${theirCanvas!.id}, 1, 'point', 0, 0, ${erased}, now(), ${erased}) RETURNING id`;
  await sql`INSERT INTO canvas_comments (thread_id, author_user_id, body, mentions)
            VALUES (${canvasThread!.id}, ${erased}, 'Lighter grout here', ${`{${erased}}`}::uuid[])`;
  await sql`INSERT INTO canvas_comment_reads (document_id, user_id) VALUES (${theirCanvas!.id}, ${erased})`;
  await sql`INSERT INTO canvas_versions (document_id, number, snapshot, element_count, doc_version, made_by)
            VALUES (${theirCanvas!.id}, 1, '[]'::jsonb, 0, 1, ${erased})`;
  await sql`INSERT INTO canvas_shares (document_id, token_hash, role, created_by, expires_at)
            VALUES (${theirCanvas!.id}, ${'c'.repeat(64)}, 'viewer', ${erased}, now() + interval '1 day')`;
  await sql`INSERT INTO canvas_exports (document_id, requested_by, format, scope, doc_version)
            VALUES (${theirCanvas!.id}, ${erased}, 'png', '{"kind":"board"}'::jsonb, 1)`;
  // EC-012 stage 1 = DS-037 (0048): a plan room opened in the room designer; the link goes too.
  await sql`INSERT INTO plan_room_links (owner_user_id, plan_id, plan_room_id, design_project_id,
              linked_plan_version, linked_design_version, reviewed_plan_version, reviewed_design_version, base)
            VALUES (${erased}, ${plan!.id}, 'r1', ${project!.id}, 1, 1, 1, 1, '{}'::jsonb)`;
  // BF-131 / DS-058 (0056): a quote linked to the person's plan, accepted; both go with the plan.
  const [quote] = await sql<{ id: string }[]>`
    INSERT INTO plan_quotes (plan_id, plan_version, pro_document_version, conversation_id,
                             professional_id, professional_name_snapshot, title_snapshot,
                             body_snapshot, totals_snapshot, snapshot_hash, linked_by_user_id)
    VALUES (${plan!.id}, 1, 1, ${asHomeowner!.id}, ${otherPro}, 'Other Pro', 'Quote', '{}'::jsonb,
            '{}'::jsonb, ${'a'.repeat(64)}, ${erased})
    RETURNING id`;
  await sql`INSERT INTO plan_quote_acceptances (quote_id, action, by_user_id, wording_version, snapshot_hash)
            VALUES (${quote!.id}, 'accepted', ${erased}, 'qa-1', ${'a'.repeat(64)})`;
  // And another member's copy of a quotation the person sent as a professional: kept, renamed.
  const [quotePlan] = await sql<{ id: string }[]>`
    INSERT INTO home_plans (owner_user_id, title, current_version) VALUES (${other}, 'Their flat', 1)
    RETURNING id`;
  await sql`INSERT INTO plan_quotes (plan_id, plan_version, pro_document_version, conversation_id,
                                     professional_id, professional_name_snapshot, title_snapshot,
                                     body_snapshot, totals_snapshot, snapshot_hash, linked_by_user_id)
            VALUES (${quotePlan!.id}, 1, 1, ${asProfessional!.id}, ${myPro}, 'Erased Pro Name', 'Quote',
                    '{}'::jsonb, '{}'::jsonb, ${'b'.repeat(64)}, ${other})`;
  // Scenario 2 W1.09 (0099): a drawing issue of the person's own plan goes with the plan.
  await sql`INSERT INTO drawing_issues (plan_id, version, sequence, revision, purpose, paper, lint_summary,
                                        status_at_issue, issued_by, issued_by_name_snapshot)
            VALUES (${plan!.id}, 1, 1, 'A', 'information', 'A4', '{"errors":0,"warnings":0}'::jsonb,
                    'user_edited', ${erased}, 'Erased Person')`;
  // Scenario 2 W3.01 (0110): a specification line the person wrote on another member's plan.
  const [specFinish] = await sql<{ id: string }[]>`
    INSERT INTO catalogue_finishes (slug, label, family, tone, swatch_hex, surfaces)
    VALUES ('deletion-diff-paint', 'Fixture paint', 'paint', 'light', '#F4F1EA', '{wall}')
    RETURNING id`;
  const [specLine] = await sql<{ id: string }[]>`
    INSERT INTO spec_items (plan_id, subject_kind, subject_id, finish_id, created_by)
    VALUES (${quotePlan!.id}, 'wall_face', 'room1:w1:0', ${specFinish!.id}, ${erased})
    RETURNING id`;
  // Scenario 2 W3.02 (0111): a sample the person asked for and photographed on that plan.
  const [samplePhoto] = await sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status)
    VALUES (${erased}, 'spec_sample', 'spec-samples/deletion-diff.jpg', 'image/jpeg', 1000, 'clean')
    RETURNING id`;
  await sql`INSERT INTO spec_samples (line_id, plan_id, requested_by, file_id, recorded_by, recorded_at,
                                      content_hash)
            VALUES (${specLine!.id}, ${quotePlan!.id}, ${erased}, ${samplePhoto!.id}, ${erased}, now(),
                    ${'b'.repeat(64)})`;
  // Scenario 2 W1.07 (0097): a lock the person added on another member's plan, and one they stopped.
  await sql`INSERT INTO plan_locks (plan_id, lock_id, lock, created_by, created_by_name_snapshot)
            VALUES (${quotePlan!.id}, 'lock-1',
                    '{"id":"lock-1","kind":"outer_walls","label":"Keep the outside walls","quote":"keep the walls","created_at":"2026-11-30T06:00:00.000Z"}'::jsonb,
                    ${erased}, 'Erased Person')`;
  await sql`INSERT INTO plan_locks (plan_id, lock_id, lock, created_by, removed_by, removed_at)
            VALUES (${quotePlan!.id}, 'lock-2',
                    '{"id":"lock-2","kind":"plot","label":"Keep the plot","quote":null,"created_at":"2026-11-30T06:00:00.000Z"}'::jsonb,
                    ${other}, ${erased}, now())`;
  // SI-003 (0069): the person last changed the plan capture on another member's plan; the capture
  // stays with its plan and no longer names them (W0.01, 29 Nov 2026).
  await sql`INSERT INTO spatial_captures (plan_id, state, updated_by_user_id)
            VALUES (${quotePlan!.id}, '{}'::jsonb, ${erased})`;
  // DS-063 (0043): the person's drawing sheet exports go, their PDF file marked deleted for J-15.
  const [sheets] = await sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, derivation)
    VALUES (${erased}, 'plan_export', 'exports/plans/diff.pdf', 'application/pdf', 2000, 'plan_export')
    RETURNING id`;
  await sql`INSERT INTO plan_exports (plan_id, version, requested_by_user_id, status, stage, file_id)
            VALUES (${plan!.id}, 1, ${erased}, 'ready', 'ready', ${sheets!.id})`;
  // BF-140 (0053, 0054): the person on another member's plan as an editor who saved a version,
  // started and resolved a thread and commented; and a link and an invitation on their own plan.
  const [otherProject] = await sql<{ id: string }[]>`
    INSERT INTO home_projects (owner_user_id, name) VALUES (${other}, 'Their flat') RETURNING id`;
  const [otherPlan] = await sql<{ id: string }[]>`
    INSERT INTO home_plans (owner_user_id, project_id, title, current_version)
    VALUES (${other}, ${otherProject!.id}, 'Their flat', 2) RETURNING id`;
  await sql`INSERT INTO home_plan_versions (plan_id, version, scene, findings, errors, warnings, status, created_by)
            VALUES (${otherPlan!.id}, 1, '{}'::jsonb, '[]'::jsonb, 0, 0, 'user_edited', ${other}),
                   (${otherPlan!.id}, 2, '{}'::jsonb, '[]'::jsonb, 0, 0, 'user_edited', ${erased})`;
  await sql`INSERT INTO plan_members (plan_id, user_id, role, status, invited_by)
            VALUES (${otherPlan!.id}, ${erased}, 'editor', 'active', ${other})`;
  // AHS-P02.4 (0129): a geometry preview the person asked for on the other member's plan.
  await sql`INSERT INTO geometry_jobs (plan_id, plan_version, object_id, requested_by, spec_hash,
                                       executor_id, executor_version, compiler_version, limits)
            VALUES (${otherPlan!.id}, 2, 'table_1', ${erased}, ${hex64()}, 'manifold', 'v1',
                    'parts-compiler@1', '{}'::jsonb)`;
  await sql`INSERT INTO plan_members (plan_id, invited_phone_hash, invited_phone_last4, role, invited_by)
            VALUES (${plan!.id}, ${hex64()}, '1234', 'viewer', ${erased})`;
  await sql`INSERT INTO plan_shares (plan_id, kind, token_hash, created_by)
            VALUES (${plan!.id}, 'link', ${hex64()}, ${erased})`;
  const [thread] = await sql<{ id: string }[]>`
    INSERT INTO plan_threads (plan_id, made_on_version, anchor_kind, created_by, resolved_at, resolved_by)
    VALUES (${otherPlan!.id}, 2, 'plan', ${erased}, now(), ${erased}) RETURNING id`;
  await sql`INSERT INTO plan_comments (thread_id, author_user_id, body, mentions)
            VALUES (${thread!.id}, ${erased}, 'Pooja room in the north east', ARRAY[${other}]::uuid[]),
                   (${thread!.id}, ${other}, 'Agreed', ARRAY[${erased}]::uuid[])`;
  await sql`INSERT INTO plan_comment_reads (plan_id, user_id, last_read_at)
            VALUES (${otherPlan!.id}, ${erased}, now())`;
  // BF-141 (0057, 0058): the person as a reviewer and site visitor on another member's plan (a
  // review with a comment, a visit with a measured wall and a photo, an approval they withdrew), and
  // as an owner whose own plan has a review, a visit and an approval by someone else.
  const otherProUser = await user('+919800000034', 'Meera Rao');
  const reviewerPro = await professional(otherProUser, 'meera-rao-bf141', 'Meera Rao');
  const review = async (planId: string, owner: string, reviewer: string, pro: string) => {
    const [r] = await sql<{ id: string }[]>`
      INSERT INTO plan_reviews (plan_id, version, owner_user_id, reviewer_user_id, reviewer_professional_id,
                                status, scope, reviewer_name_snapshot, registration_body, registration_no_snapshot,
                                registration_checked_at, geometry_fingerprint, outcome, summary, submitted_at,
                                request_expires_at)
      VALUES (${planId}, 1, ${owner}, ${reviewer}, ${pro}, 'submitted', ARRAY['layout']::text[], 'Asha Rao',
              'coa', 'CA/2010/1', now(), 'g1-x', 'no_concerns', 'Looks fine', now(), now() + interval '14 days')
      RETURNING id`;
    return r!.id;
  };
  const asReviewer = await review(otherPlan!.id, other, erased, myPro);
  await sql`INSERT INTO plan_review_comments (review_id, author_user_id, finding_key, body)
            VALUES (${asReviewer}, ${erased}, 'PL-DOOR-01||o1', 'Widen this door')`;
  const [visitAsVisitor] = await sql<{ id: string }[]>`
    INSERT INTO site_visits (plan_id, version, owner_user_id, visitor_user_id, visitor_professional_id,
                             review_id, visitor_name_snapshot, expires_at)
    VALUES (${otherPlan!.id}, 1, ${other}, ${erased}, ${myPro}, ${asReviewer}, 'Asha Rao', now() + interval '30 days')
    RETURNING id`;
  const [measured] = await sql<{ id: string }[]>`
    INSERT INTO site_measurements (visit_id, element_id, drawn_mm, measured_mm)
    VALUES (${visitAsVisitor!.id}, 'w1', 4000, 4010) RETURNING id`;
  const [photo] = await sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes)
    VALUES (${erased}, 'site_photo', ${`incoming/${randomUUID()}`}, 'image/jpeg', 10) RETURNING id`;
  await sql`INSERT INTO site_measurement_photos (measurement_id, file_id) VALUES (${measured!.id}, ${photo!.id})`;
  await sql`INSERT INTO execution_approvals (plan_id, version, owner_user_id, owner_name_snapshot, reviewer_user_id,
                                             reviewer_review_id, reviewer_name_snapshot, wording_version,
                                             withdrawn_at, withdrawn_by)
            VALUES (${otherPlan!.id}, 1, ${other}, 'Neha Jain', ${erased}, ${asReviewer}, 'Asha Rao', 'draft',
                    now(), ${erased})`;
  const onMine = await review(plan!.id, erased, otherProUser, reviewerPro);
  await sql`INSERT INTO site_visits (plan_id, version, owner_user_id, visitor_user_id, visitor_professional_id,
                                     review_id, visitor_name_snapshot, expires_at)
            VALUES (${plan!.id}, 1, ${erased}, ${otherProUser}, ${reviewerPro}, ${onMine}, 'Meera Rao',
                    now() + interval '30 days')`;
  await sql`INSERT INTO execution_approvals (plan_id, version, owner_user_id, owner_name_snapshot, reviewer_user_id,
                                             reviewer_review_id, reviewer_name_snapshot, wording_version)
            VALUES (${plan!.id}, 1, ${erased}, 'Asha Rao', ${otherProUser}, ${onMine}, 'Meera Rao', 'draft')`;
  const [aiRun] = await sql<{ id: string }[]>`
    INSERT INTO ai_runs (user_id, capability, prompt_version, input_hash, consent_version, data_left_india)
    VALUES (${erased}, 'design_brief', 'v1', ${hex64()}, 'v1', false) RETURNING id`;
  // EC-009 (0046): a redesign goes with its project (and its run) by cascade.
  await sql`INSERT INTO room_redesigns (run_id, user_id, project_id, base_version, source_file_id, request)
            VALUES (${aiRun!.id}, ${erased}, ${project!.id}, 0, ${sheets!.id}, '{}'::jsonb)`;
  // EC-011 (0047): a version goes with its project, and the project's pointer with it.
  const [version] = await sql<{ id: string }[]>`
    INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
    VALUES (${project!.id}, ${erased}, 1, 'original', ${sheets!.id}, ${sheets!.id}, false) RETURNING id`;
  await sql`UPDATE design_projects SET current_redesign_version_id = ${version!.id} WHERE id = ${project!.id}`;
  // EC-011a (0063): a redesign PNG export goes, its file marked deleted for J-15.
  const [png] = await sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, derivation, source_file_id)
    VALUES (${erased}, 'redesign_export', 'exports/redesigns/diff.png', 'image/png', 2000, 'redesign_export',
            ${sheets!.id})
    RETURNING id`;
  await sql`INSERT INTO redesign_exports (version_id, project_id, requested_by_user_id, status, stage, file_id)
            VALUES (${version!.id}, ${project!.id}, ${erased}, 'ready', 'ready', ${png!.id})`;
  await sql`INSERT INTO ai_usage (user_id, capability, period_start) VALUES (${erased}, 'design_brief', current_date)`;
  // G-24 (0082): their balance and their credit history go with the account.
  await sql`INSERT INTO credit_accounts (user_id, balance) VALUES (${erased}, 3)`;
  await sql`INSERT INTO credit_ledger (user_id, kind, amount, balance_after, idempotency_key)
            VALUES (${erased}, 'starter', 3, 3, 'starter')`;
  // EC-018 (0065): their redesign links and named approval go with the project; the checklist steps
  // they wrote or ticked go with their home project.
  await sql`INSERT INTO redesign_shares (project_id, version_id, kind, token_hash, expires_at, created_by)
            VALUES (${project!.id}, ${version!.id}, 'link', ${hex64()}, now() + interval '7 days', ${erased})`;
  await sql`UPDATE design_projects SET approved_redesign_version_id = ${version!.id}, approved_at = now(),
                                       approved_by_user_id = ${erased}
             WHERE id = ${project!.id}`;
  await sql`INSERT INTO home_project_steps (project_id, position, title, done_at, done_by, created_by)
            VALUES (${homeProject!.id}, 0, 'Soil test', now(), ${erased}, ${erased})`;
  // ARD 03A (0067): the AI Redesign workspace rows go with the person (spec, reference, edit, turn);
  // the edit names the version it started from.
  await sql`UPDATE design_projects SET kind = 'workspace', source_file_id = ${sheets!.id} WHERE id = ${project!.id}`;
  await sql`INSERT INTO workspace_specs (project_id, user_id, spec, compiler_version, prompt_version)
            VALUES (${project!.id}, ${erased}, '{}'::jsonb, 'c1', 'p1')`;
  await sql`INSERT INTO workspace_references (project_id, user_id, file_id, role)
            VALUES (${project!.id}, ${erased}, ${sheets!.id}, 'style')`;
  await sql`INSERT INTO workspace_edits (project_id, user_id, base_version_id, kind, scope, instruction)
            VALUES (${project!.id}, ${erased}, ${version!.id}, 'colour', 'whole', 'Warmer walls')`;
  await sql`INSERT INTO workspace_turns (project_id, user_id, role, text)
            VALUES (${project!.id}, ${erased}, 'member', 'Make it warmer')`;
  // AI3-06 (0104): a remembered line of the person's project.
  await sql`INSERT INTO design_project_memory (project_id, user_id, kind, text, approved_by_member)
            VALUES (${project!.id}, ${erased}, 'requirement', 'Keep the pooja corner', true)`;
  // AI3-09 (0106): a furniture spec in the person's project (their words).
  await sql`INSERT INTO furniture_specs (owner_id, project_id, category, title, brief)
            VALUES (${erased}, ${project!.id}, 'chair', 'Oak chair', 'Dining chair in oak')`;
  // AI3-10 (0107): a check record of a shelf the person typed.
  await sql`INSERT INTO validation_records (owner_id, project_id, run_id, subject_kind, subject_label, layer,
                                            method_id, method_version, code_version, inputs, input_sources,
                                            result, status)
            VALUES (${erased}, ${project!.id}, gen_random_uuid(), 'member_item', 'Shelf', 4, 'beam.ss.udl', '1',
                    'checks-1', '[]'::jsonb, '[]'::jsonb, '{}'::jsonb, 'incomplete')`;
  // AI3-12 (0108): a revision reason the person tapped and a preference pair of their run.
  await sql`INSERT INTO design_revisions (object_kind, object_id, from_version, to_version, actor_id,
                                          actor_role, reason_code, consent_basis, consent_version)
            VALUES ('design', ${project!.id}, 1, 2, ${erased}, 'professional', 'clearance',
                    'item_tap', 'ai3-12.v1')`;
  const pairOutputs = await sql<{ id: string }[]>`
    INSERT INTO ai_run_outputs (run_id, variant_index)
    VALUES (${aiRun!.id}, 7), (${aiRun!.id}, 8) RETURNING id`;
  await sql`INSERT INTO ai_preference_pairs (owner_id, project_id, chosen_output_id, rejected_output_id,
                                             consent_version)
            VALUES (${erased}, ${project!.id}, ${pairOutputs[0]!.id}, ${pairOutputs[1]!.id},
                    'ai3-12.pairs.v1')`;
  await sql`INSERT INTO ai_run_events (run_id, step, started_at) VALUES (${aiRun!.id}, 'resolve_inputs', now())`;

  // EC-017 (0064): their supplier membership ends with the phone cleared, their enquiries go (the
  // messages cascade), a reply they wrote for the supplier keeps its text with no person named, and
  // a profile change they proposed no longer names them.
  const [sup] = await sql<{ id: string }[]>`
    INSERT INTO catalogue_suppliers (slug, name, profile_draft, profile_draft_at, profile_draft_by)
    VALUES ('diff-supplier', 'Diff Supplier', '{}'::jsonb, now(), ${erased}) RETURNING id`;
  await sql`INSERT INTO catalogue_supplier_members (supplier_id, phone, user_id, status, linked_at)
            VALUES (${sup!.id}, '+919800000041', ${erased}, 'active', now())`;
  // Scenario 2 W0.06 (0094): a 3D model they uploaded for the supplier stays with the supplier
  // and no longer names them.
  const [daFile] = await sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes)
    VALUES ('7a7e11b0-0000-4000-8000-000000000001', 'design_asset', 'incoming/' || gen_random_uuid(),
            'model/gltf-binary', 100)
    RETURNING id`;
  // Published under a permission that has since been revoked: the erasure must still pass.
  const [daSrc] = await sql<{ id: string }[]>`
    INSERT INTO catalogue_sources (kind, name, supplier_id)
    VALUES ('supplier_sheet', 'Diff sheet', ${sup!.id}) RETURNING id`;
  const [daPerm] = await sql<{ id: string }[]>`
    INSERT INTO catalogue_source_permissions (source_id, granted_by_name, granted_on, evidence_ref,
                                              allow_display, allow_download, allow_transform,
                                              allow_commercial)
    VALUES (${daSrc!.id}, 'Diff owner', current_date - 2, 'Diff evidence', true, false, false, true)
    RETURNING id`;
  await sql`INSERT INTO design_assets (kind, status, title, file_id, permission_id, owner_kind,
                                       owner_id, validation, published_at, created_by_user)
            VALUES ('model', 'published', 'Diff model', ${daFile!.id}, ${daPerm!.id}, 'supplier',
                    ${sup!.id}, 'passed', now(), ${erased})`;
  await sql`UPDATE catalogue_source_permissions SET revoked_at = now(), revoked_reason = 'Diff revoked'
             WHERE id = ${daPerm!.id}`;
  const [enq] = await sql<{ id: string }[]>`
    INSERT INTO catalogue_supplier_enquiries (supplier_id, product_name_snapshot, user_id, consent_at, consent_version)
    VALUES (${sup!.id}, 'Diff bed', ${erased}, now(), 'ec017-1') RETURNING id`;
  await sql`INSERT INTO catalogue_supplier_enquiry_messages (enquiry_id, sender, sender_user_id, body, client_msg_id)
            VALUES (${enq!.id}, 'member', ${erased}, 'Asha asks about teak', ${randomUUID()})`;
  const [otherEnq] = await sql<{ id: string }[]>`
    INSERT INTO catalogue_supplier_enquiries (supplier_id, product_name_snapshot, user_id, consent_at, consent_version)
    VALUES (${sup!.id}, 'Diff bed', ${other}, now(), 'ec017-1') RETURNING id`;
  await sql`INSERT INTO catalogue_supplier_enquiry_messages (enquiry_id, sender, sender_user_id, body, client_msg_id)
            VALUES (${otherEnq!.id}, 'supplier', ${erased}, 'Yes, in teak', ${randomUUID()})`;

  await sql`INSERT INTO leads (kind, name, phone, email, message, consent_notice_id, converted_user_id)
            VALUES ('homeowner_interest', 'Asha Rao', '+919800000031', 'asha@example.test',
                    'Kitchen in Sector 56', ${notice!.id}, ${erased})`;

  // W0.04: an approval the person made.
  await sql`INSERT INTO approvals (subject_kind, subject_id, subject_version, scope, decision, approver_user_id,
                                   approver_role, approver_name_snapshot, wording_version, content_hash)
            VALUES ('execution', ${randomUUID()}, 1, 'execution', 'approved', ${erased}, 'professional',
                    'Asha Rao', 'draft-counsel-2026-11-16', ${'d'.repeat(64)})`;

  await sql`INSERT INTO data_requests (user_id, kind, status, requested_at, execute_after)
            VALUES (${erased}, 'deletion', 'pending', now() - interval '15 days', now() - interval '1 hour')`;
}

beforeAll(async () => {
  temp = await createTempDatabase();
  await seedEverything();
  columns = await userColumns();
  before = await countsFor(erased, columns);
});

afterAll(async () => {
  await temp?.drop();
});

describe('the deletion diff (D-TC-111)', () => {
  it('finds the user-linked columns and the seed reaches every one of them', () => {
    expect(columns.length).toBeGreaterThanOrEqual(34);
    const empty = columns.filter((c) => before[c] === 0);
    expect(empty).toEqual([]);
    // The keep list names only columns that exist.
    for (const col of Object.keys(KEEP)) expect(columns, col).toContain(col);
  });

  it('leaves no row pointing at the erased member outside the keep list', async () => {
    expect(await runDeletion(temp.sql)).toEqual({ erased: 1 });
    const after = await countsFor(erased, columns);
    const left = Object.entries(after)
      .filter(([col, n]) => n > 0 && !(col in KEEP))
      .map(([col, n]) => `${col}: ${n}`);
    expect(left).toEqual([]);
    // Other members' rows are untouched where they do not point at the person.
    expect((await countsFor(other, ['reports.reporter_user_id']))['reports.reporter_user_id']).toBe(
      1,
    );
  });

  it('keeps the kept rows free of what the person wrote or who they are', async () => {
    const sql = temp.sql;
    const [u] = await sql`SELECT status, phone, name, email FROM users WHERE id = ${erased}`;
    expect(u).toEqual({ status: 'deleted', phone: null, name: null, email: null });
    // W4.05: no email row of the erased person is left to send (queued ones went with the notices).
    const emails = await sql`
      SELECT 1 FROM notification_deliveries d JOIN notifications n ON n.id = d.notification_id
       WHERE n.user_id = ${erased} AND d.channel = 'email'`;
    expect(emails).toHaveLength(0);
    // W4.06: no SMS row of the erased person is left either.
    const texts = await sql`
      SELECT 1 FROM notification_deliveries d JOIN notifications n ON n.id = d.notification_id
       WHERE n.user_id = ${erased} AND d.channel = 'sms'`;
    expect(texts).toHaveLength(0);
    const [p] =
      await sql`SELECT display_name, business_name, bio FROM professionals WHERE user_id = ${erased}`;
    expect(p).toEqual({ display_name: 'Former member', business_name: null, bio: null });
    const files = await sql<{ purpose: string; deleted: boolean }[]>`
      SELECT purpose::text, deleted_at IS NOT NULL AS deleted FROM files WHERE owner_user_id = ${erased}
       ORDER BY purpose`;
    expect(files).toEqual([
      { purpose: 'cover', deleted: true },
      { purpose: 'message', deleted: false },
      { purpose: 'plan_export', deleted: true },
      // W4.04 (AC-10): an evidence photo on a job goes with their files; the milestone stays.
      // W4.01 (AC-09): their snag photo too; the snag stays.
      { purpose: 'project_evidence', deleted: true },
      { purpose: 'project_evidence', deleted: true },
      // W4.03: their photo on a closed job too; the closed job stays.
      { purpose: 'project_evidence', deleted: true },
      // W4.02: the handover pack they asked for goes with their files; the job stays.
      { purpose: 'project_export', deleted: true },
      // EC-011a: a redesign PNG waiting for the sweep goes with the AI files.
      { purpose: 'redesign_export', deleted: true },
      // BF-141: a wall photo the person took on another member's site visit goes with their files;
      // the measured length stays in that owner's record.
      { purpose: 'site_photo', deleted: true },
      // W3.02: a sample photo goes with their files; the sample stays on the owner's plan, unnamed.
      { purpose: 'spec_sample', deleted: true },
    ]);
    expect(
      await sql`SELECT 1 FROM project_evidence WHERE uploaded_by_user_id = ${erased}`,
    ).toHaveLength(0);
    expect(
      await sql`SELECT 1 FROM project_milestone_date_changes WHERE changed_by_user_id = ${erased}`,
    ).toHaveLength(0);
    expect(
      await sql`SELECT 1 FROM project_milestones m JOIN projects p ON p.id = m.project_id
                 WHERE p.homeowner_user_id = ${erased}`,
    ).toHaveLength(1);
    // W4.02: the job in handover they ran as the professional is cancelled as account_closed.
    expect(await sql`SELECT status, cancel_code FROM projects WHERE title = 'Living room'`).toEqual(
      [{ status: 'cancelled', cancel_code: 'account_closed' }],
    );
    // W4.03: the closed job they ran as the professional is kept closed, its milestone and date move
    // stay with no mover named, and their photo row is gone.
    expect(await sql`SELECT status, cancel_code FROM projects WHERE title = 'Bathroom'`).toEqual([
      { status: 'closed', cancel_code: null },
    ]);
    expect(
      await sql`SELECT c.changed_by_user_id FROM project_milestone_date_changes c
                  JOIN project_milestones m ON m.id = c.milestone_id
                  JOIN projects p ON p.id = m.project_id WHERE p.title = 'Bathroom'`,
    ).toEqual([{ changed_by_user_id: null }]);
    expect(
      await sql`SELECT 1 FROM project_evidence e JOIN projects p ON p.id = e.project_id
                 WHERE p.title = 'Bathroom'`,
    ).toHaveLength(0);
    // W4.02: the pack row they asked for is gone.
    expect(
      await sql`SELECT 1 FROM project_exports WHERE requested_by_user_id = ${erased}`,
    ).toHaveLength(0);
    // W4.01 (AC-09): both snag rows stay for the professional; the photo rows are gone.
    expect(
      await sql`SELECT 1 FROM project_issues i JOIN projects p ON p.id = i.project_id
                 WHERE p.homeowner_user_id = ${erased}`,
    ).toHaveLength(2);
    expect(
      await sql`SELECT 1 FROM project_evidence e JOIN project_issues i ON i.id = e.issue_id
                 JOIN projects p ON p.id = i.project_id WHERE p.homeowner_user_id = ${erased}`,
    ).toHaveLength(0);
    expect(
      await sql`SELECT 1 FROM spec_samples WHERE requested_by = ${erased} OR recorded_by = ${erased}`,
    ).toHaveLength(0);
    // BF-141: their review and visit on another member's plan stay, with no name and no link.
    expect(
      await sql`SELECT reviewer_user_id, reviewer_name_snapshot, registration_no_snapshot FROM plan_reviews
                 WHERE owner_user_id = ${other}`,
    ).toEqual([
      {
        reviewer_user_id: null,
        reviewer_name_snapshot: 'Former Tatva professional',
        registration_no_snapshot: null,
      },
    ]);
    expect(
      await sql`SELECT visitor_user_id, visitor_name_snapshot FROM site_visits WHERE owner_user_id = ${other}`,
    ).toEqual([{ visitor_user_id: null, visitor_name_snapshot: 'Former Tatva professional' }]);
    // W0.04: their approvals row stays with the former-member name (AC-10).
    expect(
      await sql`SELECT approver_name_snapshot AS name FROM approvals WHERE approver_user_id = ${erased}`,
    ).toEqual([{ name: 'Former Tatva member' }]);
    // Their own plan's review, visit and approval went with the plan.
    expect(await sql`SELECT 1 FROM plan_reviews WHERE owner_user_id = ${erased}`).toEqual([]);
    expect(await sql`SELECT 1 FROM execution_approvals WHERE owner_user_id = ${erased}`).toEqual(
      [],
    );
    // BF-140 / DS-060: their comment keeps its place in the thread with no text and no author.
    expect(
      await sql`SELECT body, author_user_id, deleted_at IS NOT NULL AS removed, mentions FROM plan_comments
                 ORDER BY created_at, body NULLS FIRST`,
    ).toEqual([
      { body: null, author_user_id: null, removed: true, mentions: [] },
      { body: 'Agreed', author_user_id: other, removed: false, mentions: [] },
    ]);
    expect(await sql`SELECT note FROM reports WHERE reporter_user_id = ${erased}`).toEqual([
      { note: null },
    ]);
    // A lead the person became: contact fields erased and the link to them gone (TC14.4 fix).
    const leads = await sql`SELECT name, phone, email, message, erased_at IS NOT NULL AS erased
                              FROM leads WHERE kind = 'homeowner_interest'`;
    expect(leads).toEqual([{ name: null, phone: null, email: null, message: null, erased: true }]);
    // Other members' notifications no longer name the person.
    expect(await sql`SELECT 1 FROM notifications WHERE actor_user_id = ${erased}`).toHaveLength(0);
    // BF-131 (D-DS-331): another member's copy of the person's quotation keeps no name.
    expect(
      await sql`SELECT professional_name_snapshot AS name FROM plan_quotes WHERE linked_by_user_id = ${other}`,
    ).toEqual([{ name: 'Former Tatva professional' }]);
  });
});

describe('G-05 collections are staff-owned (0071)', () => {
  it('no collections table holds a column that points at a member, so J-10 is not involved', async () => {
    const cols = await userColumns();
    const tables = [
      'taxonomy_nodes',
      'collection_spec_fields',
      'collections',
      'collection_items',
      'collection_item_nodes',
    ];
    expect(cols.filter((c) => tables.includes(c.split('.')[0]!))).toEqual([]);
  });
});
