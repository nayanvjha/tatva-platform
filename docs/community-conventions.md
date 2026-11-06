# Design Studio community: conventions

Every community and content library phase follows this page. It was written in community Phase 1
(run order step 11, 5 Nov 2026) from the community package in
`TATVA-DOCS/29-KNOWLEDGE-BASE/03_DESIGN_STUDIO/COMMUNITY/` (the API, database, security and UI/UX
specifications). Decisions D-TC-30 to D-TC-36 in `docs/decision-log.md` record the choices made here.

## 1. Where things live

| Piece | Place |
|---|---|
| Contracts | `packages/contracts/src/community.ts` (posts, engagement, profiles, the status shape) and `library.ts` (library statuses, channels, staff status). Later phases append; nothing is reordered |
| API | One `community` module (posts, likes, comments, follows, member profiles) and one `library` module (sources, licences, assets, import job), both in `apps/api/src/modules/` (D-TC-32) |
| Switches | `features.community`, `features.studio_foryou`, `features.studio_web` (seed 022, all off), beside the existing `features.studio` and `features.licensed_content` (D-TC-30) |
| Status | `GET /community/status` (guests and members, never 404) and `GET /admin/studio/library/status` (staff). Never through `GET /app/flags`, which installed builds parse strictly (DS-05, D-TC-31) |
| App | `apps/mobile/src/lib/community.ts`: `useCommunityEnabled()` reads the status on launch and on return to the foreground, off until the server says on |
| Screen ids | `COMMUNITY_SCREENS` in `community.ts` (ST-03, ST-10 to ST-14, ST-20, ADM-30 to ADM-36). `DS-` ids belong to Track B |

## 2. Feed and eligibility

1. **One feed** (D-TC-01, built in TC-2): Ideas and curated designs share the Canvas feed
   (`GET /canvas/feed`); a design replaces its photo's idea tile, so no photo appears twice. Posts,
   when they come, join the same feed as one more content type; they never get a second surface.
2. **Published order** for everyone on public feeds (MB-7 rule); `newest` only on a member's own
   lists. No engagement sorts unless the founder allows them (CP-10).
3. **Eligibility** comes from the `ideas` view (through `ideas_eligible`) for portfolio photos, or
   from a rights-checked reader for library and member content. A row that is not eligible never
   reaches a member, in any list, search, detail or count.

## 3. Privacy and safety

1. **Blocks both ways**: `blockedBetweenSql` in every read and write between two members.
2. **404, never 403**, for anything hidden, unpublished, blocked or not owned, so the answer never
   reveals which. While `features.community` is off, every community route but the status answers
   `404 COMMUNITY_DISABLED`.
3. **Text only in request bodies**, never in a query string (MVP-D-077). Captions, comments and bios
   pass the phone-number and link screen on the server (`BLOCKED_TEXT`, held, CP-08).
4. **No text in analytics**: events carry ids, counts, enums and booleans only. Every new event is
   registered in `packages/contracts/src/events.ts` and passes the no-PII gate in `events.test.ts`.
5. **Deletion**: every table that holds a member's data joins the deletion job and the data export in
   the same Part that adds the table (`COMMUNITY_DATABASE_SCHEMA.md` section 4).
6. **Rate buckets** live in `limits.rate` (settings), never in code constants alone. Starting values
   from CP-07 (10 posts a day, 6 comments a minute, 60 likes a minute, 100 follows an hour, 24 h new
   account cool-down) are PROPOSED, not measured.

## 4. Data rules

1. **Counts are maintained columns** (likes, comments, followers) with a nightly reconcile; never
   `count(*)` per read (CP-15). Counts are small, rounded and secondary on screen.
2. **Idempotent PUT and DELETE** for likes, saves and follows; each answers the resulting state.
   `POST` creates (posts, comments, reports) take an `Idempotency-Key`.
3. **Signed keyset cursors** bound to the normalised filters and a scope name; `limit` default 20,
   most 50; `400 INVALID_CURSOR` on a mismatch.
4. **Expand-only migrations**: one enum append per migration, never edited after apply; numbers from
   `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md` first.

## 5. Content kinds and labels

Every image says what it is (D-TC-34). The kind is derived in the reader from facts, never typed by
hand:

| Kind | Label on screen | From |
|---|---|---|
| A completed Tatva project | "Photo by {professional}" | Portfolio photo of a verified professional |
| A staging sample | "Sample" | `is_sample` (seed content only) |
| Licensed or editorial | "Licensed from {source}" | Library asset with an active licence |
| Licensed (built, TC-3) | Tag "Licensed"; ST-02 shows "{source}" in place of a maker card and the licence's attribution text as the footer | Library design from a provider, contributor or creator source (D-TC-48) |
| Tatva editorial (built, TC-3) | Tag "Tatva editorial"; same footer rule | Library design on a Tatva-owned file or from the `tatva_editorial` channel (`tatva_editorial` in `StudioContentLabel`; D-TC-48) |
| A product photo | "Product photo" | Manufacturer channel |
| A member post | The member's handle | `studio_posts` (Phase 7) |
| An AI concept | "AI concept" | `ai_concept` post kind or AI output; always labelled |

Two badges sit apart from the kind and come only from facts: "Reviewed" by a professional, and
site-verified sizes. "Verified" comes only from professional verification.

**As built in TC-3 (6 Nov 2026, `a1a30f5`; D-TC-48, wording open as TC3-Q3).** A library tile shows
exactly one kind tag, "Licensed", "Product photo" or "Tatva editorial", drawn where "Sample" goes;
"Sample" wins on a seed design. The tag comes from the source channel, the content kind and the file kind in
`labelFor` (`apps/api/src/modules/library/library-shared.ts`), never from staff typing. The footer
is the licence's attribution text verbatim (caption role, secondary tone), with a link only when
the licence gives one, opened outside the app. A library tile is read aloud as "{title}, from
{source}" and cannot be saved. The staging pilot design shows "Tatva editorial" with the footer
"Photo for Tatva (staging test image)". The "Licensed from {source}" row above is the earlier
proposal; the built screens show the tag plus the source name on ST-02.

**Search chips and facet labels (built in TC-4b, 6 Nov 2026, `e19877f`; D-TC-61, D-TC-69).** A
search chip is `{ kind, slug }` with the key `kind:slug` (at most 60 characters); only the server's
search dictionary makes chips, never typed text, and only keys reach analytics
(`search_chips_used`). A chip is read aloud as "{Kind}, {label}, remove". Facet options always say
where they came from: "Confirmed by the professional or Tatva" (tags from a professional, staff or
confirmed), "Mentioned in the description" (the word list, off until TC4-Q1) and "Measured from the
photo" (J-38). A model's guess never lists or filters. Hashtag chips wait for Phase 7 (D-TC-70).

**The kind set, tags, attribution, rights line, badges and share (built in TC-5b, 6 Nov 2026,
`a119cc7`; D-TC-76 to D-TC-83).**
- **Kind set.** `contentKind()` in `packages/core/src/content/content-kind.ts` derives one of six
  kinds, `completed_project`, `editorial`, `product_photo`, `designer_concept`, `member_post` or
  `ai_concept`, from the studio source, file source, `ai_edited`, library kind, channel and post
  kind. AI wins over every other fact; an AI-edited project photo is never a completed project.
  Never stored. Served by `GET /studio/designs/{id}/attribution`.
- **Tags** (`tagFor`). None for a completed project; "Sample" on any seed design (but "AI concept"
  wins over "Sample"); otherwise "Licensed", "Tatva editorial", "Product photo", "Concept" or
  "AI concept" (AITag, with its mark). Tags are quiet, never gold. Tiles keep the frozen library
  label, so a library concept tile says "Licensed" and its detail says "Concept" (TC5-Q5).
- **Attribution line.** A project: "Photo by {name}", a 44 pt link to the professional's profile.
  A library design: "Attribution: {licence text}" verbatim, with a link only when the licence
  gives one. An AI concept: "Made with AI" and "A concept to discuss with a professional. Not to
  scale."; no person is ever named, so the maker card and Message are not drawn.
- **Rights line.** From the setting `studio.rights_line`: "Licensed to Tatva" for a library design,
  "Shared by the professional under the Tatva portfolio terms" for a project, none for AI. Both
  strings are PROPOSED for counsel (TC5-Q1, TC5-Q7). Off in production and, today, on staging too
  (TC5-Q2 needs a staff sign-in to switch it on).
- **Badges from facts only.** "Reviewed" and site-verified sizes come from pure predicates in
  `packages/core/src/content/badges.ts`. Sizes count only when every dimension is `site_verified`
  with `on_site_confirmed`. No Studio design links to a review or a design scene yet, so both are
  served false and nothing is drawn.
- **Share link form.** Text and the app link `tatva://studio/{id}` (idea design) or
  `tatva://studio/library/{id}` (library design), plus the web address only while
  `GET /community/status` says `web` and the build has a web origin. Never image bytes or
  identity. Event `studio_shared { target: 'design', target_id, channel: 'system_sheet' }` once
  per completed share. No share-link route until web Studio pages exist (C26).

**Member controls (TC-6a, D-TC-92 to D-TC-98).** "Not for me" hides one idea or design for that
member only: it leaves their feeds, search, find, same-maker and related rails, never anyone
else's, and the detail page stays readable so undo works; nothing ranks by it. It opens from a long
press or the "More options" action on C-01 and ST-01 tiles, never for guests, with "Hidden. Undo"
for 6 s. Interests (ST-05) are rooms and styles (MB-7's columns) plus confirmed material and colour
family tags, never a model's guess; they narrow the one feed only with `prefs=2` and never change
its order. A board description is up to 280 characters, screened on the server for phone numbers
and links (`screenText`, 422 `BLOCKED_TEXT`), and drawn under the board name only while
`GET /community/status` says on.

## 6. Handles

A member handle (D-TC-35) is 3 to 30 characters: lower-case letters and digits in groups joined by a
single hyphen or underscore, starting with a letter, with no six digits in a row. A professional who
posts as a member keeps their profile slug when it fits. `MemberHandle` in `community.ts` is the
rule; the database check in Phase 9 must match it (the schema draft's `^[a-z0-9_]{3,24}$` is
superseded).

## 7. Design direction (from `COMMUNITY_UI_UX_SPECIFICATION.md` section 1)

- Quiet luxury, natural materials, editorial minimalism. Photographs lead; chrome is quiet.
- **Tokens only**: colours, type, spacing and radius from the theme; the lint rules
  `no-raw-colour`, `no-raw-type`, `no-raw-font-family`, `no-raw-spacing` and `no-raw-radius` apply.
- Gold (`brand`) only on the primary action and selection; one primary action per screen.
- **No gradients, no glass effects**, no over-rounded cards (12 pt radius at most), no red hearts,
  streaks or count badges, no decorative animation.
- **Calm motion**: press scale 0.98, reduced motion respected, no parallax, no autoplay.
- No layout shift: tiles reserve height from stored sizes; thumbhash first, no shimmer.
- **44 pt targets**; every icon button has a label; status in words and an icon, never colour alone.
- Copy: British spelling, no em dashes, nouns for labels ("AI concept"), errors say what to do next.
