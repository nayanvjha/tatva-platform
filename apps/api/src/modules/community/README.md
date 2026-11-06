# community module

Design Studio community (29-KNOWLEDGE-BASE/03_DESIGN_STUDIO/COMMUNITY). One module for member posts,
likes, comments, follows and member profiles (D-TC-32). Phase 1 (community run order step 11) lands
only the switch route; later phases append their routes here. Conventions:
`docs/community-conventions.md`.

| Route | Access | What |
|---|---|---|
| `GET /community/status` | optional (guests too) | `{ enabled, foryou, web }` from `features.community`, `features.studio_foryou`, `features.studio_web` (seed 022). Never 404 |
| `POST` and `DELETE /studio/designs/{id}/hide` | session, active | TC-6a "Not for me" on a Studio design (idea or library): `{ hidden }`, idempotent; the design's own 404 when the member cannot open it; bucket `L-HIDE` (`limits.rate.studio_hide_per_min`, 60) (D-TC-93) |
| `POST` and `DELETE /ideas/{id}/hide` | session, active | The same for an idea (`IDEA_NOT_FOUND`) |

Every later route answers `404 COMMUNITY_DISABLED` while `features.community` is off.
