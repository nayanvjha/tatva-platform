# Licensed ingestion: design only (OD-01 option B)

Status: **designed, not run.** Written in MB-6 (prompt 07 section 5.8). Nothing in this document
is switched on. `features.licensed_content` is `{"enabled": false}`, the J-34 job exits at once,
and no external image has been loaded. The dry-run script exists so the founder can see what a
source would give before deciding OD-01; it needs Pixabay and Openverse keys that the founder
obtains, and it was skipped in MB-6 for that reason (phase record, AC-8).

**Update 6 Nov 2026 (Track C Part 3, TC-3, merged `a1a30f5`).** The library records, the status
graph, the rights-first reader, the expiry, review and import jobs and the takedown path are now
built (`docs/track-c-part-3-implementation.md`). The switch is still off on every environment, no
external image has been loaded, no provider key is set and no real provider adapter exists. The
corrections of `TATVA-DOCS/29-KNOWLEDGE-BASE/03_DESIGN_STUDIO/COMMUNITY/CONTENT_ACQUISITION_AND_LICENSING_STRATEGY.md`
section 7 (provider terms read 3 Nov 2026) are applied below and summed up in section 10.

The governing rule stays Canvas rule 1: Ideas are photos from verified professionals' published
projects. Everything below applies only if the founder admits a second source kind under OD-01
option B. The source of every rule here is `TATVA-DOCS/21-AI-MOODBOARD-PLAN/07` (sections 3, 6
and 9), read 24 October 2026; recheck each source's terms before switching anything on.

## 1. Tiers

| Tier | Source | Mechanism | Main constraint |
|---|---|---|---|
| 1 (preferred) | Commissioned Indian photography; founding-professional programme | Written licence or assignment; `source_kind = tatva_owned`; published under the professional where one exists | Budget (founder); model releases for any identifiable person |
| 1b | Contributor designers and architects who are not Tatva professionals (channel B), manufacturers (channel C), directly licensed creators (channel F) | Signed contributor, manufacturer (brand) or creator agreement; `content_sources.channel` `professional`, `manufacturer` or `creator_direct`; licence types `contributor-agreement`, `manufacturer-agreement`, `creator-agreement` (D-TC-39); manufacturer images take `content_kind = product_photo` and the "Product photo" tag | Counsel has not written the three agreement templates; ahead of every stock tier (added 6 Nov 2026, strategy section 7) |
| 2 | Pixabay API | Human-scale queries, 24-hour response cache, download to Tatva storage, store page URL and author | No systematic mass download; no machine-learning use; no recognisable trademarks; **written confirmation from Pixabay of the competing-service clause before any use** (strategy section 7; CQ-04) |
| 3 | Openverse (`license_type=commercial`) and Wikimedia Commons | Verify each licence at the host, store the attribution string, self-host | Exclude NC and ND; never use BY-SA items as AI references |
| 4 (capped) | Unsplash (hotlink only) and Pexels | Unsplash needs production approval and written clearance of its anti-aggregation clause; Pexels capped | Unsplash cannot be self-hosted, so it is **excluded from self-host ingestion** entirely; a hotlink-only licence can never reach `licensed` (D-TC-42), and link-out inspiration waits for TC3-Q7 (default no). **Pexels: not available; new API key issuance was paused when read on 3 Nov 2026, so it is out of the active tiers until it reopens** |
| Never | Pinterest, Houzz, Instagram, competitor galleries, Pinterest-derived datasets, LAION | | Excluded in 21/07 section 4 |

Share cap (PROPOSED, founder): external tiers together stay a minority of tiles on any first page
and are removed room by room as real supply passes the founder's threshold.

## 2. Per-source rules

| Source | Store | Cache | Rate limit | Attribution | Other |
|---|---|---|---|---|---|
| Pixabay | **Required** (permanent hotlinking is not allowed; `webformatURL` lives 24 hours) | Responses cached 24 hours | 100 requests per 60 seconds; 500 results per query | "Image from Pixabay" with the page URL, whenever results are shown; author if present | No mass download; no trademarks; no ML use |
| Openverse | Per each CC licence and the host's terms | Not set | Not published (quota headers; registered keys get more) | The `attribution` string verbatim, plus a product notice "made using Openverse but not endorsed or certified by Openverse" | Openverse does not verify licences: verify at the host; do not scrape the catalogue |
| Unsplash | **No** (hotlink `photo.urls` only) | Not applicable | 50 per hour demo, 1,000 production | "Photo by {name} on Unsplash", both links with UTM parameters; trigger the download endpoint on save | Excluded from self-host; no pipeline derivatives |
| Pexels | Allowed, no bulk copying | Not set | 200 per hour, 20,000 per month | "Photos provided by Pexels" link; photographer where possible | Capped share; no scraping for ML |

## 3. Rights record mapping

Every ingested item is a `files` row with `source_kind = licensed` (or `tatva_owned`) and a
`rights` record validated by the `RightsRecord` contract. `packages/core` `rightsCompleteness`
holds any file whose required fields are missing (J-12 sets `moderation_status = flagged`).

| Field | Pixabay | Openverse | Unsplash | Pexels | Tatva commission |
|---|---|---|---|---|---|
| `licence_id` | `pixabay` | `cc-by-4.0`, `cc-by-sa-4.0`, `cc0` or `pdm` from `license` and `license_version` | `unsplash` | `pexels` | `tatva-commission` or `tatva-assignment` |
| `source_url` | `pageURL` | `foreign_landing_url` | `links.html` | `url` | Not required |
| `source_id` | `id` | `id` | `id` | `id` | Not required |
| `author` | `user` | `creator` | `user.name` | `photographer` | Photographer |
| `author_url` | `https://pixabay.com/users/{user}-{user_id}/` | `creator_url` | `user.links.html` with UTM | `photographer_url` | Optional |
| `attribution_text` | "Image from Pixabay" | `attribution` verbatim | "Photo by {name} on Unsplash" | "Photo provided by Pexels" | Not required |
| `pulled_at` | Time of the licence check | Time of the check at the host | Time of the check | Time of the check | Not required |
| `review_due_at` | `pulled_at` plus 12 months | Same | Same | Same | Not required |
| `model_release` | Not used (people excluded) | Not used | Not used | Not used | Required when people appear |
| `restrictions` | "no trademarks" | "no AI reference" for BY-SA | "hotlink only" | Free text | Free text |

Required fields: licensed needs `licence_id`, `source_url`, `source_id`, `author`,
`attribution_text`, `pulled_at`, `review_due_at`; Tatva-owned needs `licence_id`, `author`,
`model_release`. A licence that does not fit the kind (a CC licence on a Tatva-owned file) counts
as missing.

**New rights fields (TC-3, D-TC-40).** `RightsRecord` gains four optional fields:
`allowed_ai_features`, `allowed_ai_training`, `hotlink_only` (booleans) and `licence_record_id`
(the `content_licences` row id). `expires_at` already existed. When a library file is uploaded,
`files.rights` is written as a snapshot of its licence row. A `licensed` file under an agreement
licence (`written-licence`, `contributor-agreement`, `manufacturer-agreement`, `creator-agreement`)
needs `licence_id`, `licence_record_id`, `author`, `attribution_text` and `review_due_at`; the
provider and Tatva-owned lists above are unchanged, so every older file keeps its verdict. Both AI
flags default to false on the licence row: display rights never imply AI rights.

## 4. Moderation checks (21/07 section 9.6)

External items go through the same J-12 pipeline and the same staff review queue as portfolio
photos (D-RW-04). Staff exclude, before approval:

1. Identifiable people, unless a model release is recorded.
2. Visible trademarks or logos (Pixabay and Pexels terms).
3. Text overlays and watermarks.
4. Non-interior content.
5. Obviously AI-generated stock (the feed may not hold AI concepts posing as photographs).

J-12 also holds an external item whose pHash is within `media.phash_hamming_max` of a removed
fingerprint or of a professional's published photo (it may be that professional's photo re-posted
to a stock site, or the reverse).

## 5. Attribution rendering (21/07 section 9.5)

| Source | Where shown | Text |
|---|---|---|
| Idea (portfolio) | Under the tile and on C-02 | Professional's business name, linked to the profile |
| Tatva-owned commission | C-02 footer | "Photo for Tatva by {photographer}"; professional credit where applicable |
| Pixabay | C-02 footer and B-06 web | "Image from Pixabay" with the page URL; author if present |
| Pexels | C-02 footer and B-06 web | "Photo provided by Pexels" with link; photographer where available |
| Unsplash | C-02 footer and B-06 web | "Photo by {name} on Unsplash", both links with `utm_source` and `utm_medium=referral` |
| Openverse and Commons | C-02 footer and B-06 web | The attribution string verbatim with licence name and link; "Made using Openverse" in Account, About |
| AI output | On the image and as the alt text prefix "Made with AI." | Plus "A concept to discuss with a professional. Not to scale." |

## 6. J-34 licence review

Built in MB-6 as a skeleton: `apps/worker/src/content/licence-review.ts`, maintenance job
`licence-review-sweep`, scheduled daily. While `features.licensed_content` is off it returns
`{ skipped: 'disabled' }` without a query (worker test). When on, it flags licensed files whose
`review_due_at` has passed (hidden until a staff member re-verifies). Re-fetching the source page
for the licence string, with each API's rate limit, is the remaining work before the flag can be
switched on.

## 7. Board item kind `inspiration`

Only after OD-01 option B: `board_items.kind` gains `inspiration` (21/08). An Inspiration item can
be saved to a board and, when the licence allows derivatives (CC BY, CC0, PDM, Pixabay, Pexels;
not BY-SA, not Unsplash hotlinks), used as an AI reference. It cannot open a professional profile,
cannot be messaged, and cannot appear on a public web page without its attribution block. It does
not exist in the schema today.

## 8. UI label rule

Licensed items are labelled **Inspiration**, never "Idea", and appear only in a separate
Inspiration rail or filter. They are never mixed unlabelled into the Ideas grid, which keeps the
published Ideas order rule (main photo first, newest project per professional, newest first) and
the MB-4 eligibility view unchanged: the `ideas` view admits `source_kind = user_upload` only.

## 9. Dry run

`scripts/content/licence-dry-run.mjs` (tests in `licence-dry-run.test.mjs`, part of
`pnpm test:scripts`):

```bash
PIXABAY_API_KEY=... node scripts/content/licence-dry-run.mjs --source pixabay --queries "living room,kitchen,indian home" --cap 20 --out /tmp/pixabay.csv
```

- Calls only the search API (Pixabay `https://pixabay.com/api/`, Openverse
  `https://api.openverse.org/v1/images/` with `license_type=commercial`); a test asserts that no
  image URL from the results is ever requested.
- Validates each item's licence against the controlled list, builds the rights record from what
  the API returns and names the missing fields.
- Keeps under the rate limit (one Pixabay request per 600 ms, one Openverse request per second).
- Writes a CSV: source, source id, page URL, licence, author, attribution, pass or fail, reason.
- Prints a banner saying it loads nothing; refuses `APP_ENV`, `RAILWAY_ENVIRONMENT_NAME` or
  `NODE_ENV` set to production; without the key it prints SKIPPED and requests nothing.

Keys are staging or local only and never committed. If the founder adds them to staging, list
them in `docs/deploy.md` as staging-only variables. (TC3.4 listed `PIXABAY_API_KEY` and
`OPENVERSE_TOKEN` there as staging and local only, and not set.)

## 10. Corrections and what TC-3 built (6 Nov 2026)

Corrections from `CONTENT_ACQUISITION_AND_LICENSING_STRATEGY.md` section 7 (terms read 3 Nov 2026):

| Item | Correction | Where applied |
|---|---|---|
| Pexels | Not available: new API key issuance paused. Out of the active tiers until it reopens | Section 1, tier 4 |
| Pixabay | Written confirmation of the competing-service clause before any use; human-scale queries stay | Section 1, tier 2 |
| Unsplash | Stays excluded from self-host ingestion. Link-out cards with UTM attribution only if the founder wants them (TC3-Q7, default no); a link-out can be saved only as a link | Section 1, tier 4 |
| Channels B, C and F | New tier 1b ahead of the stock tiers: contributor, manufacturer and creator agreements | Section 1 |
| Rights record | `allowed_ai_features`, `allowed_ai_training`, `hotlink_only`, `licence_record_id` added; `expires_at` already existed | Section 3 |
| Takedown clocks | Counsel to restate against the February 2026 IT Rules amendment (CQ-05) | Open, counsel |

What changed in the design since section 6 to 8 were written:

- **J-34** (section 6) still exits while the switch is off. When on, it now also sends `approved` and
  `published` library assets on a licence past `review_due_at` back to `under_review`. **J-35**
  `library-expiry-sweep` runs hourly whatever the switch says and hides an expired asset's design in
  the same transaction. **J-36** `j36-library-import` refuses production and the switch off on every
  environment, and has only a fixture adapter, so a run ends `no_adapter` (`docs/deploy.md`).
- **Board item kind `inspiration`** (section 7) is still not built. Library designs cannot be saved
  to a board in this Part (D-TC-49); board saves wait for community Phase 6 and OD-01.
- **Labels** (section 8): library designs appear only in the Studio views (`GET /studio/feed` and
  the library detail), never in the Ideas grid or the Canvas feed (TC3-Q2). Each carries one kind
  tag, "Licensed", "Product photo" or "Tatva editorial", and the licence's attribution text verbatim
  as a footer (D-TC-48; wording is TC3-Q3). The "Inspiration" name in section 8 is not used.
- **Reader gates** (D-TC-47): the view `library_designs_eligible` is the one rule. A Tatva-owned
  editorial file needs only `features.studio`; an external (`licensed`) file also needs
  `features.licensed_content`. `original` is never a public variant.
- **Never-list sources** (Pinterest, Instagram, Houzz and the rest of section 1) are refused by name
  and by licence URL with `LIBRARY_CHANNEL_REFUSED`. A research reference may store any URL as text;
  nothing ever fetches it (D-TC-57).

Switch-on gates, all open: OD-01 (TC3-Q1, founder); written provider confirmations (Pixabay CQ-04;
Unsplash if link-outs are ever wanted); counsel's contributor, manufacturer and creator agreement
templates; counsel's confirmation that portfolio terms cover Studio display and crops (KB-Q-101);
takedown clocks under the February 2026 amendment (CQ-05); retention of removed originals;
inference-time AI use of licensed images (CQ-06). The same list is in
`docs/runbooks/studio-curation.md` section 6.
