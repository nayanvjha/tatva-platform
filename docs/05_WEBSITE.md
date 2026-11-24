# 05 Website: public site specification

Written 24 Nov 2026 for Track G. Planning only: no code changed. Built by G-03 (front door) and G-04 (website), on top of G-01 (design system) and G-02 (icons). Honesty words come from the 002 spec (`TATVA-DOCS/36-HOME-DESIGN-ECOSYSTEM/04-PROMPT-002-SPECIFICATION.md` section 2) and `03_PRODUCT_ARCHITECTURE.md` section 8.

## 1. Hosting decision (D-G-01)

**Default (recorded as DEFAULT until the founder confirms):** build the new website inside `apps/web` on the public host, under the existing `src/app/site/**` segment that `src/proxy.ts` rewrites to. Keep `tatva-website` (Vite, Vercel, separate repository, v9 redesign per `36/30-AI-SWITCH-ON-STAGING.md`) live until the founder switches DNS.

Why: one token set (`@tatva/tokens`), one primitive set (G-01), one image route (`/images/[fileId]/[variant]`), one CSP and header policy (`src/proxy.ts`, `src/lib/csp.ts`), one sitemap source (`GET /seo/sitemap/:kind`). The separate site shares none of these.

Consequences:

1. The root layout reads `headers()` for the CSP nonce, so every public page renders per request today (web audit section 11). G-04 must keep the nonce and add caching where safe: static editorial sections may be cached at the edge (Caddy) only if the nonce strategy allows it; otherwise target server render times are set instead (section 8).
2. `tatva-website` pages that hold legal text (privacy, terms) stay the source until counsel text moves; the footer links to them through `WEBSITE_URL` as today.
3. DNS switch is the founder's step. Until then the new site lives on the staging host `edge-staging-32ac.up.railway.app` with `PUBLIC_INDEXING=off`.

## 2. What exists today

| Item | State | Evidence |
|---|---|---|
| Homepage | One h1 and one paragraph, no links, no images; unchanged since 1 Oct 2026 | `src/app/site/page.tsx` (20 lines) |
| Shell | Wordmark PNG; one "Design with AI" link only when signed in; footer "Tatva Environment · Gurugram" | `src/components/public/PublicShell.tsx` |
| Live public pages, unlinked | `/ideas`, `/products`, `/professionals/[slug]`, `/suppliers/[slug]`, `/help`, `/studio/plan`, `/studio/wall`, `/studio/ai/*` | web audit section 2 |
| Indexing | `PUBLIC_INDEXING` switch; `isNeverIndexed` list; robots blocks all until on, then allows `/discover` (no such route) and `/professionals/`; AI crawlers blocked | `src/lib/robots.ts`, `src/proxy.ts` |
| Metadata | `generateMetadata`, canonical, OpenGraph and JSON-LD on the two professional page types only | `src/lib/seo.ts` |
| Sitemaps | Index plus `listings`, `professionals`, `projects` from the API | `src/lib/sitemap.ts`, `packages/contracts/src/discovery.ts:397` |
| Images | 33 plain `<img>`, no `next/image`, no `images` config | web audit section 9 |
| Errors | No root `error.tsx`, no web Sentry | web audit sections 7 and 11 |
| Imagery | 18 files in `public/`: brand PNGs, fonts, 4 Wall Studio samples | web audit section 4 |

## 3. Site map and URL plan

Paths are lower case, no trailing slash (the proxy already 301s to that form). Share tokens keep their case.

| Path | Page | Indexable | Gate |
|---|---|---|---|
| `/` | Editorial homepage | Yes | none |
| `/product` | Product overview | Yes | none |
| `/collections`, `/collections/...`, `/designs/...` | Collections (spec in `07_COLLECTIONS.md`) | Yes when the collection meets the indexing rule | `features.collections` (proposed, G-07) |
| `/search` | Site search | No (`noindex, follow`) | none |
| `/inspiration` | Inspiration galleries | Yes | `features.collections` |
| `/projects-showcase`, `/projects-showcase/[slug]` | Project showcases | Yes | Professional consent (section 4.7) |
| `/studio` | Studio product page | Yes | none; the tool itself stays at `/studio/ai/workspace` (never indexed) |
| `/canvas` | Canvas product page | Yes | Shown only when `features.canvas_web` (proposed, G-13) is on |
| `/ai` | AI capabilities | Yes | none; per-capability status from `GET /app/features` |
| `/professionals` (landing), `/professionals/[slug]` (exists) | Professional tools and profiles | Yes | none |
| `/pricing` | Pricing | Yes | none |
| `/sign-in` | Sign in (exists, behind `WEB_MEMBER_SIGNIN`) | No | `WEB_MEMBER_SIGNIN=on` |
| `/welcome/*` | Onboarding steps | No | signed in |
| `/help` | Help (exists) | Yes | none |

Note: `/studio` today is a path prefix for Plan Studio, AI helpers and Wall Studio (`/studio/plan`, `/studio/ai`, `/studio/wall`). A product page at `/studio` itself does not collide with those children. The console's `/studio` is on the admin host and does not collide either.

## 4. Page-by-page specification

Every page uses the G-01 grid and primitives and the G-02 icon registry. Every image on the public site is either our own photography, a professional's image shown with consent, a licensed image with its credit line, a real Tatva output labelled "Made with AI", or a real product capture of the app. No stock mock screens.

### 4.1 Editorial homepage `/`

| Section | Content | Data source | If the data is missing |
|---|---|---|---|
| Immersive scene | One full-bleed interior scene (Tazarex lesson: one scene, not a carousel) with a real **Daylight / Evening** toggle (section 6) | Two real images of the same room: a staff-approved pair from a real Studio run or a professional's photographed pair | Static single image, no toggle |
| Headline and ask | One line in the display face ("What would you like to design today?", 002 spec 3.1) and the primary button "Start designing" | Copy file | n/a |
| Before / after | Drag slider on one real redesign (reuse `CompareSlider.tsx` pattern from Wall Studio) | A kept `redesign_versions` pair with the owner's consent, labelled "Made with AI" | Section absent |
| Six choices | Redesign a room, Plan a house, Design from scratch, Find ideas, Find products, Find a professional (002 spec 3.1) | Feature registry `GET /app/features` | A switched-off choice is absent, not greyed |
| Collections strip | 6 to 8 collection cards (Rooms, Modular spaces, Surfaces, Homes, Styles) | `GET /collections` featured slots (G-07, curated in G-25) | Section absent |
| Product tour | Studio, Canvas, Plans, Video, each a short block with a real capture | Captured screens from staging builds, refreshed per release | Block absent for modules not live |
| Professionals | "Verified home professionals in Gurugram" with 3 to 6 verified profiles | `GET /professionals` (discovery) | Section absent |
| Trust | Plain statements: how AI is labelled, where photos are processed ("may be processed outside India", D-EC-2202 help line), how licences work | `ECOSYSTEM_HELP` in contracts | n/a |
| Footer | Product links, help, legal (via `WEBSITE_URL`), city ("Gurugram"), store badges only when `APP_STORE_URL` and `PLAY_STORE_URL` exist (`StoreBadges.tsx`) | env | Badges hidden |

### 4.2 Product overview `/product`

One page that explains the connected journey (discover, save, Studio, edit, Canvas, variations, animate, export) as eight numbered steps with one real capture each. Each step links to the module page and says plainly when a step is "Not set up yet" on this version (for example image AI without a key, D-EC-03). No feature appears that is not built.

### 4.3 AI demonstrations (inside `/ai` and `/studio`)

Rules, enforced in the content model rather than by review alone:

1. A demonstration is a **stored real output**: it references an `ai_run_outputs` row (or for video, the G-18 job row) whose run finished `done` with a real provider (`ai_runs.provider` not `fake`).
2. The owner gave consent for showcase use, recorded on the row that publishes it (proposed `showcase_items` or a `collection_items` flag, G-25 decides; stop and explain if a new consent purpose is needed under the existing `consents` model).
3. The capability, model id and date are shown in small text under the demo ("Made with AI · {model} · {date}").
4. Inputs and outputs are shown together; no cherry-picked crop that hides the input.
5. If no approved demo exists for a capability, its block says "Not set up yet" with what the capability does, and no picture.

### 4.4 Collections entry

Links into `07_COLLECTIONS.md` pages: family tiles (Rooms, Modular spaces, Surfaces, Homes, Styles, Colours, Materials, Budget, Ideas and guides), then featured and recently added rails. Counts on tiles are real counts from the API.

### 4.5 Search `/search`

One box over collections, designs, products and professionals. Today: Postgres `pg_trgm` and `studio_search_text`; products search (0061). Results grouped by type, 6 per group with "See all". Photo search is not shown (gated on D-VD-01, D-VD-02; the products page already says "photo search is not set up"). Empty state: "No results for {query}" with three suggested collections from popular searches (J-37 `studio-search-popular`).

### 4.6 Inspiration galleries `/inspiration`

Editorial, staff-curated sets (for example "Pooja corners for small flats") built from collection items. Each gallery: title, a short editor's note, 12 to 40 items, credits under each image. Same card as collections (`07_COLLECTIONS.md` section 5).

### 4.7 Project showcases `/projects-showcase`

Real professional projects from `portfolio_projects` (published, not `moderation_hidden_at`, rights confirmed via `rights_confirmed_at`), with the professional's opt-in for the showcase. Page: cover, rooms, the professional's credit and a link to their verified profile, "What Tatva verified" as on the profile page. `ai_edited` projects say so.

### 4.8 Studio page `/studio`

What Studio does with real captures: photo in, room reading (sizes **Estimated**), concepts, mask edit, versions with the original kept. A "Try it" button opens `/studio/ai/workspace` (guest preview already exists, `useWorkspaceData.ts`). When image AI has no key, the page says "AI designs aren't switched on for this test version yet" (002 spec 7.5 wording).

### 4.9 Canvas page `/canvas`

Shown only once G-13 ships. Real captures of an interior board: frames, product cards with match labels, palette, comments. Button "Open Canvas" (signed in) or "Sign in to start a board".

### 4.10 AI capabilities `/ai`

A table of capabilities, each with: what it does, what it needs (photo, plan, words), what it does not do, its label, and live status from the feature registry (`Live`, `Not set up yet`). Capabilities listed only if built: room analysis, design brief, moodboard (words and colour values), room redesign, plan reading and generation, spatial explain; later image edit (G-11), video (G-18). A fixed line: "Photos and words you use with AI are sent to an outside AI service and may be processed outside India." (D-EC-2202).

### 4.11 Professional tools `/professionals`

For interior designers and architects: client boards (Canvas), Plan Studio with DXF and drawing sheets (exists), BOQ quantities (exists, no rates on the member side), plan reviews and site visits (behind counsel wording), IFC4 when D-G-08 lands. Verification explained ("What Tatva verified"). Call to action: "Create a professional profile" (phone onboarding P-01 to P-07 exists; web onboarding is section 4.14).

### 4.12 Pricing `/pricing`

Honest state while payments are not live (MVP-D-002 open, no payment code in the repository):

| State | What the page shows |
|---|---|
| Today (no payments, no credits) | "Tatva is free while we test it. AI designs have a daily limit." The limit shown is the real `ai.limits` value read from the API, not a typed number |
| After G-24 without payments (D-G-10) | Credits per capability with the cost of each action shown before it runs; "Paid plans are not available yet. Credits are granted by Tatva during testing." |
| After payments exist | Plans and top-ups with the price **next to** the trial or grant in the same block (Tazarex lesson), GST statement, refund terms link |

Never: a checkout that takes no payment, "Secured by" badges for a processor that is not live, struck-through prices, countdowns.

### 4.13 Sign in `/sign-in`

Exists (phone code, DS-008). G-03 makes it the one sign-in for the public host (today Plan Studio and suppliers have their own pages; they become redirects with `?next`). Copy notes the code length and lifetime as the phone app does. SMS is disabled on staging (D-RW-08): test numbers only; the page says nothing about it to members.

### 4.14 Onboarding `/welcome/*`

Web twin of the phone steps: consent (A-18, the seven questions), name, role, homeowner area or professional steps. Reuses the contracts and API that the phone uses (`/me/consents`, `/me`, `/me/homeowner-profile`). Ends on the member Home (`06_APPLICATION.md`).

## 5. Reference lessons from Tazarex

Source: `docs/reverse-engineering/TAZAREX_ANALYSIS.md`.

| Adopt | How Tatva does it |
|---|---|
| One immersive scene, not many rooms | Homepage section 1 is one room |
| Real daylight / evening toggle | Two real images of the same room, and the same toggle inside Studio and 3D (Plan Studio `View3D.tsx` light moods exist, Prompt 013) so the marketing control is also a product control |
| Before / after slider | Real kept redesign pair with consent |
| Price next to the trial | Pricing and any trial copy in one block |
| Languages shown up front | List only languages actually shipped (today English; Hindi strings are not done, 002 spec). No language claim before it ships |
| Real retention promise | State the real retention settings (J-31 AI retention) only once counsel confirms the wording |

| Avoid | Why |
|---|---|
| Fake checkout theatre ("Get Free Version Now", "You're All Set") | Activates nothing; breaks trust |
| Unsourced ratings ("4.9 stars", "thousands of homeowners") | Tatva has no review system (D-EC-10); show no ratings |
| Payment trust badges on a page that takes no payment | Misleading |
| Unnamed "design styles" with no gallery | Every style named on the site links to a real collection |
| Stale facts | Numbers come from the API at render time |

## 6. The daylight / evening toggle

A two-state control (`aria-pressed`) over two images of the same frame. Cross-fade 300 ms, off when `prefers-reduced-motion`. Both images preload at display size; the second loads after first paint. Alt text names the lighting. If only one image exists, the control is absent.

## 7. Responsive rules

Breakpoints already in use (web audit section 7): below 768 px (phone), 768 to 1023 px (tablet), 1024 px and above (desktop), 1280 px (wide). G-01 fixes them as tokens.

| Rule | Phone (below 768) | Tablet (768 to 1023) | Desktop (1024 and above) |
|---|---|---|---|
| Minimum width designed | 360 px | 768 px | 1024 px |
| Grid | 4 columns, 16 px gutters (G-01 sets exact tokens) | 8 columns | 12 columns, max content width set in G-01 |
| Top bar | Wordmark, search, menu sheet | Wordmark, 4 links, menu for the rest | Full links plus "Start designing" |
| Hero | Image above text, toggle under image | Side by side if landscape | Full bleed with overlay text |
| Collection cards | 2 per row | 3 per row | 4 per row |
| Before / after | Full width, 44 pt handle target | Same | Inline at content width |
| Tap targets | 44 pt minimum (phone a11y sweep rule) | Same | Pointer sizes, focus ring visible |
| Sticky call to action | Bottom bar with "Start designing" after the hero scrolls away | None | None |

Text never sits on an image without a scrim that meets contrast. No horizontal page scroll at any width.

## 8. Performance (targets, not measurements)

Targets for G-04 and G-26 to measure with `e2e/web-vitals.spec.ts` extended to the homepage and one collection page: LCP under 2.5 s and CLS under 0.1 at 360 px with Lighthouse mobile throttling (the spec already uses these conditions for profile pages). Hero image served in WebP from the existing `w800` and display variants; G-03 adds responsive `srcset` through the image route because `next/image` is not used today.

## 9. SEO

### 9.1 Metadata

`generateMetadata` on every indexable page: title (under 60 characters, target), description (under 160, target), canonical from `PUBLIC_WEB_URL`, OpenGraph and Twitter cards, `siteName: 'Tatva'`, share image (`public/brand/tatva-share.png` or the page's own hero). Titles never carry inflated counts ("3000+ designs"); a count, if shown, is the real count.

### 9.2 Structured data (JSON-LD, only fields we actually hold)

| Page | Types |
|---|---|
| Homepage | `Organization`, `WebSite` with `SearchAction` to `/search` |
| Collection listing | `CollectionPage`, `ItemList`, `BreadcrumbList` |
| Design detail | `CreativeWork` with `ImageObject` (`creditText`, `license` when the licence permits naming it), `BreadcrumbList` |
| Professional profile and work | Existing types in `src/lib/seo.ts` |
| Help and guides | `Article`, `FAQPage` only when the questions are visible on the page |

No `AggregateRating` or `Review` anywhere (no review system). No `Product` offers with prices while D-EC-0601 holds.

### 9.3 Sitemaps

Extend `GET /seo/sitemap/:kind` and `src/lib/sitemap.ts` with kinds `pages` (static editorial), `collections`, `designs`, `guides`. `lastmod` is the row's real `updated_at`, not a build timestamp (BuildFlow uses one timestamp for all URLs; avoid). The worker's hourly `sitemap-refresh` job rebuilds the cache.

### 9.4 Indexing switch

`PUBLIC_INDEXING` stays the single switch (off on staging). `isNeverIndexed` keeps `/studio/plan*`, `/studio/ai*`, `/studio/wall*`, `/supplier*`, `/sign-in`, `/shared/*`, `/rooms/*` and adds `/search`, `/welcome/*`, the member app paths and facet combinations deeper than one level (`07_COLLECTIONS.md` section 11). G-03 fixes `src/lib/robots.ts`, which allows `/discover` and disallows paths that do not exist. The AI crawler block (GPTBot, ClaudeBot, CCBot, Google-Extended) stays unless the founder decides otherwise.

## 10. States on public pages

Every public page gets `loading.tsx` (none exist under `src/app/site` today), an `error.tsx` that reports to Sentry (G-03 adds web Sentry), and `not-found.tsx`. Words follow 002 spec section 7: "Something went wrong on our side." with Try again; not found or private: "This link is private or has expired."

## 11. Analytics

First-party events only, through the existing `POST /events` (`events` module) and the event catalogue in `packages/contracts/src/events.ts`. Proposed events (G-04): `site_section_viewed`, `site_cta_clicked` (with the CTA id), `site_toggle_used` (daylight or evening), `site_compare_dragged`. No third-party pixels, no advertising identifiers.

## 12. Acceptance (summary; full list in G-04 section 11)

1. The homepage links to every live feature and to no feature that is off.
2. Every image on the site has a recorded source: own, professional with consent, licensed with credit, or a real Tatva output labelled "Made with AI".
3. Pricing shows the honest state for the current payment and credit status.
4. Every indexable page has metadata, canonical and the JSON-LD listed in 9.2; robots and sitemaps list only routes that exist.
5. Lighthouse mobile run on the homepage meets the section 8 targets or the gap is recorded.
6. axe-core shows no serious violations on the homepage, pricing and one collection page.
