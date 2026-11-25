# G-07 record: collections discovery on the web

Date: 25 Nov 2026. Branch `claude/track-g-07-collections-web`, cut from `main` `24e3fdf1`, in the single Track G session.
Prompt: `docs/implementation-prompts/G-07-COLLECTIONS-WEB.md`. Numbers reserved: migration **0072**, seed **070**, contracts **0.141.0**.

## 1. Stop-and-explain: views for Trending (task 9), written before the migration

**Evidence.** `idea_views` (0044) is `(user_id NOT NULL, portfolio_image_id NOT NULL, viewed_at)` with primary key `(user_id, portfolio_image_id)`: one row per member per Ideas photo, overwritten on each view. It cannot count (a) a signed-out visitor (`user_id NOT NULL`), (b) a library or AI-concept design (no portfolio image), or (c) one view per person per day (the key has no day). Trending (07 section 4) needs all three.

**Options.**
| Option | For | Against |
|---|---|---|
| A. Widen `idea_views` (nullable user, add design and day) | One table | Changes a table Ideas reads for "recently viewed" and its primary key: a drop and rename of the key, which master plan rule 8 sends to the founder |
| B. New `design_views` (design, viewer key, day) | Leaves Ideas untouched; exact de-duplication by key | One more table, which J-10 must cover |
| C. Count from `analytics_events` | No new table | Events are first-party analytics with a retention and opt-out policy; ranking content from them mixes purposes, and the events table is not indexed for this |

**Chosen: B.** `design_views (design_id, viewer_key, day, user_id NULL)` with primary key `(design_id, viewer_key, day)`. `viewer_key` is `u:{user id}` for a member, or `a:{sha256 of a random session id}` for a visitor: a short-lived random id the browser makes (never the IP, never a fingerprint; section 8 of the prompt). `user_id` is kept only so J-10 deletes a member's rows. Rows older than 30 days are deleted by the trending job. No existing table changes.
