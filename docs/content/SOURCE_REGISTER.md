# Content source register (G-09)

Written 25 Nov 2026. A source is used only when it is registered in `content_sources`, has a licence row in `content_licences` with `allowed_display`, and (for a licensed provider) passed `scripts/content/licence-dry-run.mjs`. This file mirrors what is on file; the database is the record.

| Source | `content_sources` id | Licence id | Allowed uses | Attribution | Expiry | Dry run | Use for launch |
|---|---|---|---|---|---|---|---|
| Tatva editorial (own or commissioned photography) | not registered yet | none yet | display, commercial (to be written in the photographer licence) | "Photo: Tatva" or the photographer's credit | per licence | not applicable (own) | **Waiting**: needs the founder's budget, a photographer and property releases |
| Professional portfolios | not a `content_sources` row: portfolio images publish through the existing portfolio path (`rights_confirmed_at`) | not applicable | display on Tatva, collections use only with the opt-in | "Photo: {professional}" | while the project stays published | not applicable | **Waiting**: needs each professional's collections opt-in per project |
| Pixabay | not registered | none | to check | to check | to check | **SKIPPED** 25 Nov 2026: no `PIXABAY_API_KEY` in the environment, nothing requested | **Not used** |
| Openverse | not registered | none | to check | to check | to check | **SKIPPED** 25 Nov 2026: no `OPENVERSE_TOKEN` in the environment, nothing requested | **Not used** |
| AI-generated originals | channel `ai_generated` | not applicable | AI concept collections only (rule 7) | "Made with AI" | not applicable | not applicable | **Not made**: image key not supplied (D-EC-03); no rule 7 decision row |

Never used, whatever the request: images from Livspace or any other website, from Pinterest, Instagram or Houzz (`content_sources_never_ck` refuses those names), or from a social network or competitor.
