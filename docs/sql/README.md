# Saved SQL

Read-only queries for the content and moderation dashboards. P15 has not chosen a dashboard
location yet, so they live here (MB-6, prompt 07 section 5.9); the MB-4 Ideas metrics stay in
`infra/load/ideas-metrics.sql`. Run any of them with `psql "$DATABASE_URL" -f docs/sql/<file>`;
none writes. Each was run on a migrated and seeded local database with a small fixture on
26 October 2026 (phase record, MB-6).

| File | Metric | What it answers | Notes |
|---|---|---|---|
| `m08-duplicate-rate.sql` | M-08 | Share of the last 30 days' images that match another owner's image, exact (sha256) or near (pHash within `media.phash_hamming_max`) | The threshold is a placeholder (D-MB6-03) until measured on the evaluation set |
| `m09-rights-completeness.sql` | M-09 | Licensed and Tatva-owned files with every required rights field, and any incomplete one that is public (should be 0) | The field lists match `packages/core` `rightsCompleteness`; empty until OD-01 admits a second source kind |
| `ideas-exclusions.sql` | none | Ideas exclusions and inclusions in 90 days by reason category, plus how many are excluded now | Reasons are free text, so the category is a keyword match; unmatched is "other" |
| `removal-requests.sql` | none | Removal requests by kind: met, late, open on time, overdue, acknowledged late, removed, median hours to resolve | Clocks from `moderation.rights_ack_hours` and `moderation.rights_resolve_hours` (counsel to confirm) |
| `tag-removals.sql` | none | Staff tag removals per week for 12 weeks with the most removed tag | Reads `audit_log` `tag.remove`; the tag name is in `before.tag_name` from MB-6 on |
