# Reference analysis: Tazarex, TryBuildFlow and Livspace

Written 24 Nov 2026 for Track G (`docs/00_MASTER_PLAN.md`). Planning only: no code changed. This is the short version. The detailed studies are:

- [`reverse-engineering/TAZAREX_ANALYSIS.md`](reverse-engineering/TAZAREX_ANALYSIS.md): consumer AI interior app funnel, terms and store listing.
- [`reverse-engineering/BUILDFLOW_ANALYSIS.md`](reverse-engineering/BUILDFLOW_ANALYSIS.md): Indian AEC AI workflow product (TryBuildFlow).
- [`reverse-engineering/LIVSPACE_COLLECTIONS_ANALYSIS.md`](reverse-engineering/LIVSPACE_COLLECTIONS_ANALYSIS.md): Livspace Design Ideas collections, taxonomy and magazine.
- [`reverse-engineering/COMPETITOR_FEATURE_MATRIX.md`](reverse-engineering/COMPETITOR_FEATURE_MATRIX.md): one matrix comparing all three with Tatva today and the Tatva target, row ids used below (for example DD8, FP15).

All three were read on 23 Nov 2026 from public pages only: no sign-in, no install, no trial, no images downloaded. Every figure quoted is the vendor's own and is cited in the detailed file. Inferences are marked "(inferred)". The earlier Livspace, Snapterior and Houspire comparison (`TATVA-DOCS/38-COMPETITOR-PARITY-AUDIT/03-MASTER-PARITY-MATRIX.md`) stays valid; this analysis adds Tazarex and TryBuildFlow, which 38 did not study, and goes deeper on Livspace's collections. Nothing here contradicts 38: commerce, bookings and milestones stay in 38's order and outside Track G.

## 1. Tazarex: "AI Home Design: Room Interior"

### 1.1 What it is

An iPhone, iPad, Mac and Vision Pro app from TAZAREX s.r.o. (Brno, Czech Republic), one of six utility apps from the same developer (the others include a Kegel trainer and a face rating app). The study read its web funnel at `home.tazarex.space/funnel/`, its terms, privacy and refund pages, and the US App Store listing. No Android listing was found. Source: `TAZAREX_ANALYSIS.md` sections 2 and 3.

### 1.2 Real versus advertised

| Real (seen) | Advertised only |
|---|---|
| A single long funnel page with one furnished flat, a daylight and evening toggle, and a before and after drag slider; all assets pre-rendered | Photo to redesign, styles, palettes, text edits, furniture choice, save and share |
| Price in one card: 3 day free trial, then USD 7.99 per week, auto-renewing | Speed ("instantly", "in seconds"), with no figure |
| Two overlay panels ("Get Free Version Now", "You're All Set!") that activate nothing and end at an App Store link | "Secured by Stripe", Face ID and encryption claims on a page that takes no payment |
| Refund terms (48 hours after trial, 14 day window, two payments) and a retention promise (uploads 60 s, results 600 s) | 4.9 stars and "thousands of homeowners"; the US store showed one rating at 1.0 on the same day |

Source: sections 3 to 8 and the capability table in section 11. Nothing in the app was tested.

### 1.3 Patterns Tatva adopts

| Pattern | Why | G prompt |
|---|---|---|
| Lead with one immersive scene and two cheap interactions (lighting toggle, before and after slider), built on real Tatva output | Explains the product in seconds and loads fast on a low-end phone | G-04 |
| Make the lighting toggle a real product feature, not only an advert | Daylight against evening light is a genuine decision for Indian flats (inferred) | G-11, G-19 |
| Price and trial promise in the same block | The opposite of Tazarex; protects against refunds and review damage | G-04, G-24 |
| Surface Hindi and regional languages where homeowners first look | Tazarex buries Hindi in a 16 language footer list | G-01, G-04 (inferred) |
| A numbered image retention promise, true and enforced by a job | A strong trust line when it is real | G-26, G-04 (inferred) |
| A store-style information block (size, devices, languages) sourced from the build | Familiar and honest when current | G-04, G-28 (inferred) |

### 1.4 Patterns Tatva rejects

| Pattern | Reason |
|---|---|
| Fake checkout theatre | Misleads the visitor; ends at a different paywall |
| Weekly auto-renew framed as free | Invites chargebacks and store review damage in India |
| Unsourced social proof and trust badges with no transaction | Teaches visitors to distrust the rest of the copy |
| Unnamed styles with no gallery | A buyer cannot judge taste before paying |
| Pre-rendered images presented as product output with no label | Breaks Tatva's "no fake AI" rule (master plan rule 5) |
| Shared privacy policy across unrelated apps; advertising identifiers | Tatva's policy covers Tatva only; minimal identifiers (inferred DPDP point, not a legal opinion) |
| Stale hand-typed facts (53.74 MB on the funnel against 565.2 MB on the store) | Figures should come from the build |

## 2. TryBuildFlow (trybuildflow.in)

### 2.1 What it is

An Indian AEC (architecture, engineering and construction) AI workflow product from GENAI DATA SOLUTIONS PRIVATE LIMITED, version badge "2.1", sold to architects, engineers, BIM managers and quantity surveyors on Starter, Pro and Studio plans. Text, drawings or photos go in; an editable plan, an IFC model, a priced bill of quantities and a walkthrough video come out. Three entry points sit on one engine: templates, standalone tools and a node canvas. Homeowners, contractors and developers are not named as audiences. Source: `BUILDFLOW_ANALYSIS.md` sections 2 and 3.

### 2.2 Real versus advertised

| Real (seen) | Advertised only |
|---|---|
| Public pricing with credit costs per operation, plan sizes and top-up rules | Plan generation, drawing reading, 2D editor with Vastu, IFC4 model, in-browser walkthrough |
| Six template cards and seven workflow demos with node chains and time estimates | DWG, DXF and IFC conversion to IDS-validated IFC with a conversion report |
| The chrome of a node canvas on `/demo` (Add a node, Describe it, Save, Run) | BOQ to IS 1200 with sample lines at CPWD DSR rates; the subtotal is a vendor sample |
| Named providers in copy (GPT-4o for reading, Kling for video) | Renders "checked against the plan"; 1080p walkthrough video; elevations with provenance labels; Structura |
| Stated rules: price before a run, refund when a job returns nothing, results with warnings stay charged | Community sharing; public share and view links (inferred from robots.txt paths) |

No independent reviews were found. Several inconsistencies were recorded: Bengaluru footer against a Berlin contact page, "24+" against 31 nodes, 24 months against 120 days for inactivity, a future date stamp on the demo canvas, and unfilled grievance officer fields. Source: sections 4 to 11.

### 2.3 Patterns Tatva adopts

| Pattern | Why | G prompt |
|---|---|---|
| Several entry points to one engine (templates, single tools, a full editor) | Homeowners and professionals need different doors to the same Plan Studio and Studio engines | G-12, G-21 (inferred) |
| Name every workflow "X to Y" and treat the name as the contract | Makes jobs clear to a homeowner and to the founder | G-12, G-18, G-21 (inferred) |
| Price before run, refund on empty failure, warnings stay charged, stated in the pricing copy | The fair rule set for metered AI | G-24 |
| Provenance labels on every output (measured, read from drawing, assumed; grade and counts) | Same idea as Spatial intelligence confirmations; extend to plan reading, BOQ lines and exports | G-21, G-23 |
| Review gates before export or sharing | A homeowner should never share an unreviewed estimate | G-21, G-23 |
| One project with tabbed results and a status | Clearer than three separate project concepts | G-10 |
| Free viewing and editing, metered generation only | Reviewing should never cost the homeowner | G-24 |
| Plan-gated previews (a locked preview rather than nothing) | Motivates an upgrade or a professional hand-off (inferred) | G-24 |
| Input hygiene tips before upload (title floors, name rooms, prefer DXF) | Improves reading quality at no cost | G-21 (inferred) |
| Honest tutorial videos that say where waits are cut | Matches Tatva's no-mock-screens rule | G-04 (inferred) |
| IFC4 as an interchange format | Professionals expect it; Tatva has none | G-23 (D-G-08) |
| Image to video and camera-path walkthroughs | The motion line Tatva lacks | G-18, G-20 |

### 2.4 Patterns Tatva rejects

| Pattern | Reason |
|---|---|
| A node graph editor as the main surface | Homeowners need named templates and Studio, not wiring; the naming is adopted without the graph |
| Natural-language workflow builder | Not needed once templates exist; adds a surface without a clear user (inferred) |
| A structural design package | Needs an engineer's liability and inputs Tatva does not hold; the vendor names no design code |
| Inconsistent retention and location statements | One stated, enforced figure; one consistent identity |
| Professional-only audience | Tatva serves homeowners first and professionals alongside |

## 3. Livspace Design Ideas

### 3.1 What it is

The public design gallery (`/in/design-ideas`), magazine and linked pages of India's best-known interior design and build company. The study covered information architecture only: about 130 text fetches of the hub, 28 categories, child collections, eight detail pages, magazine types, categories and articles, and partial sitemaps. Livspace's wider offer (consultation, calculators, shop, designer canvas, 3D and project tracking) was covered by the earlier 38 study and is not repeated here. Source: `LIVSPACE_COLLECTIONS_ANALYSIS.md` sections 1 and 2.

### 3.2 Real versus advertised

| Real (seen) | Advertised only |
|---|---|
| A hub of 28 categories in four groups (Rooms, Modular Spaces, Areas and Surfaces, Homes by BHK), child collections for kitchen layouts, wardrobe types, door types and BHK homes | Trust strip on every page (lifetime warranty, 45-day move-in, 146 quality checks, EMIs); not verified |
| Detail pages with a labelled specification block whose fields vary by category | Calculator and quote results (behind modal forms, not submitted) |
| A magazine of about 3,060 to 3,170 articles (sitemap estimate) in four types and about 40 categories | Counts in titles ("N+") that disagree with hub figures and result lines |
| No filters, no sort, no breadcrumbs, no per-design save anywhere in Design Ideas | |
| Data quality faults: leaking categories, "10000 results" fallbacks, page 2 serving page 1, staging-host links, slug collisions, mixed units | |

Style, colour and material exist only as words inside titles, slugs and articles; there is no style, colour or material section. Source: sections 3 to 9.

### 3.3 Patterns Tatva adopts

| Pattern | Why | G prompt |
|---|---|---|
| Groups for rooms, modular units, surfaces and whole homes, covering every Livspace category and child | Matches how Indian homeowners search (inferred) | G-05 |
| Child collections as saved queries over facets, so counts are always computed | Removes Livspace's count mismatches | G-05 |
| Add style, colour and material groups and a budget band with honest data states | Where Livspace is absent and Tatva already holds the facets | G-05, G-07 |
| A typed specification schema per family (room, modular unit, surface, whole home) with units and a measured or estimated flag | Livspace's field sets vary and mix units | G-05 |
| Filters, sort, breadcrumbs, per-card save and share, similar designs on every detail page | All absent or uneven at Livspace | G-07, G-08 |
| URL grammar: one canonical path per design ending in a short stable id; pagination on the child's own path | Avoids Livspace's pagination and slug bugs | G-05, G-07 |
| Guides that link to their collections and back | Livspace's magazine links mostly to itself | G-05, G-09 (inferred) |
| City as a facet on any collection | Livspace has city pages for kitchens only; 38 does not recommend city landing pages now | G-05 (inferred) |
| Load-more on top of crawlable numbered pages; per-category sitemaps under an index | Serves phones and crawlers at once (inferred) | G-07 |

### 3.4 Patterns Tatva rejects

| Pattern | Reason |
|---|---|
| Copying any Livspace image, title, FAQ answer or card copy | Rights rules; only the structure is studied |
| Listings driven by free-text queries | Causes leaking categories and fallback catalogues |
| Hard-coded counts in titles | Drift and disagreement |
| Category-generic FAQs repeated on every detail page | Low value and prone to mismatched answers |
| Promo tiles inside the result grid and repeated quote CTAs | Clutters the grid; Tatva keeps one clear action per card (inferred) |
| Product items filed as surfaces (kitchen sink under Areas) and mixed wall treatments with wall furniture | Muddles the taxonomy |

## 4. Design principles drawn from the references

1. **Show real output, labelled.** Every image, clip and number on the site or in the product is real Tatva output or a labelled sample. AI output always carries its label. (Tazarex counter-example; G-04, G-11.)
2. **The name is the contract.** Every workflow is named "X to Y" and does what it says. (TryBuildFlow; G-12, G-18, G-21.)
3. **Say what was measured and what was assumed.** Provenance on every element, dimension, quantity and rate. (TryBuildFlow and Livspace counter-example; G-05, G-21, G-23.)
4. **Review before you share.** A gate sits before any estimate, export or plan reading leaves the member's hands. (TryBuildFlow; G-21, G-23.)
5. **Price before run, refund on empty failure, free to view.** Never charge for looking, editing or reviewing. (TryBuildFlow; G-24.)
6. **Price and promise together.** A trial is never shown without its price. No weekly auto-renew. (Tazarex counter-example; G-04, G-24.)
7. **Only linkable claims.** Ratings, counts and trust lines appear only with a source. (Tazarex and Livspace counter-examples; G-04.)
8. **Taxonomy, not search, drives a listing.** Explicit assignments, computed counts, real empty states, 404 for unknown slugs. (Livspace counter-example; G-05, G-07.)
9. **Every listing can be filtered, sorted and saved.** Style, colour, material, budget, size and city with counts. (Livspace gap; G-07.)
10. **One project, many tabs.** Every module writes to one project and asset library. (TryBuildFlow; G-10.)
11. **Two cheap interactions beat a video.** Lighting toggle and before and after slider, light enough for a low-end phone. (Tazarex; G-04, G-19.)
12. **Hindi where people look first.** Languages are surfaced in the first screen, with a real Devanagari font. (Tazarex counter-example; G-01, G-04, inferred.)
13. **Facts from the build.** File sizes, counts, links and hosts are generated, environment-aware and checked in CI. (Tazarex and Livspace counter-examples; G-26.)
14. **One consistent identity and policy.** One location, one retention figure, one privacy policy for Tatva's data only. (TryBuildFlow and Tazarex counter-examples; G-04, G-26.)

## 5. Open points this analysis does not settle

- Elevation sheets and DWG import are advertised by TryBuildFlow; Track G covers DXF import (G-21) and IFC4 (G-23) only. Elevations are a candidate after G-23 (inferred), not scheduled.
- Whether TryBuildFlow's advertised features work could not be checked without an account. Nothing in Tatva's plan depends on their claims being true.
- Livspace's mobile behaviour (sticky CTA, save without sign-in, app links) was not observable from text fetches.
- Embedding-based "similar designs" and photo search remain gated on D-VD-01 and D-VD-02; G-07 leaves the slot ready.
