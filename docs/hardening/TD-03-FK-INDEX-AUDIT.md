# TD-03 foreign-key index audit (G-26 gap)

Run 26 Nov 2026 in the Track G gaps pass, on a fresh local database with every migration to 0085 applied. The query is `infra/load/sql/fk-index-audit.sql` (read only). It lists foreign keys with no index that starts with the key's columns.

## Result

- **194 foreign keys** have no matching index.
- **47** point at `staff` (who approved, created or decided something). Staff rows are never deleted and these columns are not joined on member paths, so they need no index.
- The rest point at tables that are deleted or erased often, or joined on member pages. Those are listed below by parent table.

## Why it matters

When a parent row is deleted, Postgres checks every child table for rows that point at it. With no index, each check reads the whole child table. Account erasure (J-10) deletes `users` rows and the file purge (J-15) deletes `files` rows, so these two are the first to look at.

## Candidates on hot parents

- **users** (39): `board_items.added_by_user_id`, `board_shares.created_by`, `design_projects.approved_by_user_id`, `plan_members.invited_by`, `plan_quotes.linked_by_user_id`, `project_members.invited_by`, `projects.created_by_user_id`, `board_exports.requested_by_user_id`, `canvas_versions.made_by`, `catalogue_suppliers.profile_draft_by`, `leads.converted_user_id`, `plan_exports.requested_by_user_id`, `plan_reviews.owner_user_id`, `plan_shares.created_by`, `redesign_shares.created_by`, `site_visits.owner_user_id`, `workspace_edits.user_id`, `workspace_references.user_id`, `canvas_threads.resolved_by`, `catalogue_supplier_enquiry_messages.sender_user_id`, `execution_approvals.owner_user_id`, `execution_approvals.reviewer_user_id`, `execution_approvals.withdrawn_by`, `file_tags.created_by`, `home_project_steps.created_by`, `home_project_steps.done_by`, `plan_quote_acceptances.by_user_id`, `plan_review_comments.author_user_id`, `plan_threads.created_by`, `plan_threads.resolved_by`, `project_estimates.decided_by_user_id`, `project_events.actor_user_id`, `workspace_specs.user_id`, `workspace_turns.user_id`, `board_canvases.updated_by_user_id`, `design_versions.created_by`, `home_plan_versions.created_by`, `spatial_captures.updated_by_user_id`, `plan_comment_reads.user_id`
- **files** (25): `professionals.cover_file_id`, `board_items.file_id`, `studio_designs.file_id`, `collections.cover_file_id`, `data_requests.export_file_id`, `design_projects.source_file_id`, `redesign_exports.file_id`, `board_exports.file_id`, `canvas_documents.thumbnail_file_id`, `canvas_exports.file_id`, `content_licences.evidence_file_id`, `plan_exports.file_id`, `redesign_versions.file_id`, `redesign_versions.original_file_id`, `catalogue_product_images.file_id`, `catalogue_source_permissions.evidence_file_id`, `home_projects.cover_file_id`, `room_redesigns.saved_file_id`, `room_redesigns.source_file_id`, `boards.cover_file_id`, `catalogue_finish_maps.file_id`, `catalogue_ingest_images.file_id`, `catalogue_variant_assets.file_id`, `room_redesign_products.image_file_id`, `spatial_captures.file_id`
- **ai_runs** (5): `redesign_versions.run_id`, `workspace_edits.run_id`, `workspace_references.analysis_run_id`, `workspace_turns.run_id`, `room_photo_sets.reading_run_id`
- **ai_run_outputs** (2): `project_assets.ai_run_output_id`, `board_items.ai_run_output_id`
- **redesign_versions** (6): `project_assets.redesign_version_id`, `ai_runs.base_version_id`, `design_projects.approved_redesign_version_id`, `design_projects.current_redesign_version_id`, `redesign_versions.source_version_id`, `workspace_edits.result_version_id`
- **home_plans** (2): `project_assets.plan_id`, `home_plans.based_on_plan_id`
- **boards** (2): `project_assets.board_id`, `projects.board_id`
- **canvas_documents** (1): `project_assets.canvas_document_id`
- **design_projects** (1): `redesign_exports.project_id`
- **conversations** (3): `plan_quotes.conversation_id`, `redesign_shares.conversation_id`, `pro_documents.conversation_id`
- **messages** (4): `conversations.homeowner_last_read_message_id`, `conversations.professional_last_read_message_id`, `pro_documents.sent_message_id`, `project_events.message_id`
- **professionals** (3): `plan_reviews.reviewer_professional_id`, `site_visits.visitor_professional_id`, `content_sources.professional_id`

## Decision taken in this pass

- **No index migration was written.** Migrations run inside the api image on deploy, in a transaction. A plain `CREATE INDEX` there locks the table for writes while it builds, which is a production risk on large tables.
- **Recommended next step:** read the table sizes from production with this query (it prints `child_size`). Then add indexes for the `users` and `files` children first, with `CREATE INDEX CONCURRENTLY`, run by hand outside a migration, one at a time, and record each in a migration comment.
- Small tables (under a few thousand rows) can be left.
