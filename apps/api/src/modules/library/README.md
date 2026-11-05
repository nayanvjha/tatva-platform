# library module

The Design Studio content library (29-KNOWLEDGE-BASE/03_DESIGN_STUDIO/COMMUNITY,
CONTENT_INGESTION_PIPELINE.md): sources, licences, assets and the thirteen statuses (D-TC-32). Phase 1
(community run order step 11) lands only the staff status route; Phase 3 adds the tables, the import
job and the console routes. Conventions: `docs/community-conventions.md`.

| Route | Access | What |
|---|---|---|
| `GET /admin/studio/library/status` | staff: ops, support, super_admin | `{ licensed_content, studio, community }`, booleans only |
