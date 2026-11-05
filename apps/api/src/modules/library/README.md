# library module

The Design Studio content library (29-KNOWLEDGE-BASE/03_DESIGN_STUDIO/COMMUNITY,
CONTENT_INGESTION_PIPELINE.md): sources, licences, assets and the thirteen statuses (D-TC-32). Phase 1
landed the staff status route; Track C Part 3 (TC3.2) adds the records, the assets and the status
graph (`libraryTransition` in `@tatva/core`, D-TC-42). Conventions: `docs/community-conventions.md`.

Every write takes `X-Action-Reason` and writes one audit row; every status move also writes a
`library_asset_events` row and the `library_asset_transitioned` server event in its transaction. A
refused move answers 409 `LIBRARY_TRANSITION_REFUSED` with `details.missing`. Library files are owned
by the holder user `LIBRARY_HOLDER_USER_ID` (D-TC-52); no reference URL is ever fetched (D-TC-57).

| Route under `/admin/studio/library` | Access | What |
|---|---|---|
| `GET status` | all staff | `{ licensed_content, studio, community }`, booleans only |
| `GET sources`, `POST sources`, `PATCH sources/:id` | read all; write ops, super_admin | sources; `member` and `ai_generated` refused |
| `GET licences`, `POST licences`, `PATCH licences/:id` | read all; write ops, super_admin | licences; terms fixed, expiry only earlier |
| `GET assets`, `POST assets`, `GET assets/:id`, `PATCH assets/:id` | read all; write ops, super_admin | assets, detail with rights and history |
| `POST assets/:id/relink` | ops, super_admin (C1) | new licence: back to `under_review`, design hidden |
| `POST assets/:id/upload`, `POST assets/:id/upload/complete` | ops, super_admin | holder-owned upload with the rights snapshot; J-12 queued |
| `POST assets/:id/transition` | ops, super_admin (C1) | one move along the graph; publish writes the Studio design |
