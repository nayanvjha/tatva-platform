# Competitor feature matrix: Tazarex, TryBuildFlow, Livspace and Tatva

Written 24 Nov 2026 for Track G (`docs/00_MASTER_PLAN.md`). Planning only: no code changed. One row per capability, grouped by the twelve modules of the founder's brief plus Website and conversion, Pricing and credits, and Admin and content.

## 1. Sources and how to read the matrix

### 1.1 Sources

| Column | Source |
|---|---|
| Tazarex | `docs/reverse-engineering/TAZAREX_ANALYSIS.md` (funnel and terms read 23 Nov 2026; app not installed) |
| TryBuildFlow | `docs/reverse-engineering/BUILDFLOW_ANALYSIS.md` (public pages read 23 Nov 2026; no account) |
| Livspace | `docs/reverse-engineering/LIVSPACE_COLLECTIONS_ANALYSIS.md` (Design Ideas, magazine and linked pages read 23 Nov 2026). Rows outside Design Ideas (3D, renders, calculators, shop, consultation, project tracking) come from the earlier parity matrix `TATVA-DOCS/38-COMPETITOR-PARITY-AUDIT/03-MASTER-PARITY-MATRIX.md` and are marked "(38)"; they were not restudied |
| Tatva today | The 24 Nov 2026 audits of `main` (API and database, web, mobile, worker and AI, design system) summarised in `docs/00_MASTER_PLAN.md` section 2 and `docs/01_REPOSITORY_AUDIT.md` |
| Tatva target and G prompt | `docs/00_MASTER_PLAN.md` sections 5 to 8. Where the plan does not name the prompt for a row, the mapping is this document's proposal and is marked "(inferred)" |

### 1.2 Cell vocabulary

Competitor cells:

| Word | Meaning |
|---|---|
| Demonstrated | Shown working on a public page, as a static sample, a recording, a screenshot or a page component, but not usable by a visitor as the product itself |
| Advertised | Claimed in the vendor's own copy, pricing or store listing; not seen working |
| Testable | A visitor can use or read it without an account, and the study did so |
| Absent | Not found on any page read. This means "not seen", not proof that the vendor lacks it |
| Unverified | Could not be checked without an account, an install or a paid trial |

Tatva today cells:

| Word | Meaning |
|---|---|
| Working | Code, data and tests exist and it runs end to end on local or staging. Many Working features are switched off in production, which has every `features.*` switch seeded off; the cell says so where it matters |
| Partially working | Built, but a key part is missing, gated by an outside input (usually the image AI key, D-EC-03), unlinked, or on one platform only |
| UI-only | A screen or control with nothing real behind it |
| Missing | No code |
| Broken | Code exists but cannot work as configured |
| Outdated | Present but on old foundations |

A short note in brackets follows the word where it helps. No cell invents a figure; any figure shown is the vendor's own and is cited in the detailed file.

## 2. The matrix

### 2.1 Design Discovery

| Capability | Tazarex | TryBuildFlow | Livspace | Tatva today | Tatva target | G prompt |
|---|---|---|---|---|---|---|
| DD1 Room-wise inspiration gallery | Absent | Absent | Testable (28 categories in four groups) | Partially working (Ideas feed and Studio categories; web pages unlinked; thin content) | Nine-group collection taxonomy covering every Livspace category and child | G-05, G-07 |
| DD2 Hub with category counts | Absent | Absent | Testable (hub, title and H1 counts disagree) | Missing | Counts computed from the index, shown once | G-05, G-07 |
| DD3 Child collections (layout, BHK, door type, unit type) | Absent | Absent | Testable (chip rows; pagination points at the parent path) | Missing | Saved queries over facets, each on its own path with a real page 2 | G-05 |
| DD4 Style collections | Absent (no named styles) | Absent | Absent (no style section; styles only inside titles) | Partially working (style facet and staff style taxonomy; no collection pages) | One collection per style, grouped into style families | G-05, G-07 |
| DD5 Colour collections and pairings | Advertised ("palettes", no swatches) | Absent | Absent (two kitchen colour children only) | Partially working (colour family facet; no pages; no pairing facet) | Colour family collections with named shades and pairings | G-05, G-07 |
| DD6 Material and finish collections | Absent | Absent | Absent (one granite child; vocabulary inside titles) | Partially working (material facet; finish, pattern, shape facets missing) | Material collections with finish children | G-05, G-07 |
| DD7 Whole homes by BHK and type | Absent | Absent | Testable (1, 2, 3 BHK; 4BHK path is a search fallback) | Missing | BHK and home type collections including 4BHK and villa | G-05, G-09 |
| DD8 Filters on listings | Absent | Absent | Absent (no filters anywhere in Design Ideas) | Partially working (Studio facets on the phone; product filters on the web; none on ideas) | Style, colour, material, budget band, size, city, with counts per option | G-07 |
| DD9 Sort | Absent | Absent | Absent | Partially working (products only) | Newest, most saved, size, budget | G-07 |
| DD10 Design detail with structured spec block | Absent | Absent | Testable (field sets vary; units mixed; no measured or estimated marker) | Partially working (photo, maker, related ideas; no spec block) | Shared core spec plus family fields, typed sizes with unit and measured or estimated flag | G-05, G-07 |
| DD11 Similar designs | Absent | Absent | Testable (newer pages only; older pages prev and next only) | Partially working (related ideas by facet) | Facet overlap on every detail page; embedding similarity later in the same slot | G-07 (embeddings gated D-VD-01, D-VD-02) |
| DD12 Per-design save and share | Advertised ("save and share", not shown) | Absent | Absent (header wishlist only) | Partially working (save to boards on the phone; no web boards) | Save and share on every card and detail page, web and phone | G-07, G-08 |
| DD13 Breadcrumbs | Absent | Absent | Absent | Missing | On every listing and detail page | G-07 |
| DD14 Text search of designs | Absent | Absent | Unverified | Partially working (phone search; web backend only) | Web search over collections | G-07 |
| DD15 Search by photo | Absent | Absent | Absent | UI-only (web says "not set up") | Same slot as DD11 once embeddings are decided | G-07 (gated D-VD-01, D-VD-02) |
| DD16 Editorial guides linked to collections | Absent | Advertised (blog and seven tutorials; not played) | Testable (magazine; articles link to articles far more than to listings) | Missing (one static help page) | Guides that link their collections and back | G-05, G-09 (inferred) |
| DD17 City as a facet | Absent | Absent | Testable (kitchen-only city pages) | Missing for designs (localities exist for professionals) | City facet on any collection, not city landing pages | G-05 (inferred) |
| DD18 Licence or AI label on every image | Absent (no labels seen) | Unverified | Unverified | Partially working (content licences, rights checks and `made_with_ai` exist; not applied to collections yet) | Every collection image has a recorded licence or an "AI-generated" label | G-06, G-09 |
| DD19 Empty states instead of fallback catalogues | Absent | Unverified | Absent (empty child shows "10000 results") | Working (shared EmptyState and NotAvailable components) | Same rule on every collection path; unknown slugs return 404 | G-07 |
| DD20 Discovery on the phone | Absent (iOS app only, untested) | Absent | Unverified (separate mobile art seen in image names) | Working behind flags (Ideas feed, Studio, masonry) | Collections, filters and save on the phone | G-08 |

### 2.2 AI Studio

| Capability | Tazarex | TryBuildFlow | Livspace | Tatva today | Tatva target | G prompt |
|---|---|---|---|---|---|---|
| AS1 Room photo intake with quality checks | Advertised | Advertised (photo input on Pro) | Absent | Working (web and phone; refuses people and documents) | Unchanged; shared by Studio and Canvas | G-12 |
| AS2 Sample photos to try without uploading | Absent | Unverified (templates need an account) | Absent | Working (web wall samples; four phone samples) | Kept | G-12 |
| AS3 Named styles with an example each | Advertised (three moods, no list) | Absent | Absent | Partially working (styles list public; generation needs the image key) | Named styles with one real example each | G-11, G-12 |
| AS4 Several concepts per run | Unverified | Unverified | Absent | Partially working (1 to 4 on the phone, 1 to 3 on the web; image key not supplied) | Variations recorded as project assets | G-11 |
| AS5 Named progress stages | Absent | Unverified (no progress UI on any public page) | Absent | Partially working (stages polled from `/ai/runs/:id`; shown only once a run can start) | Same stages across image, video and plan jobs | G-11, G-18 |
| AS6 Version history, keep original untouched, restore | Absent | Unverified | Absent | Partially working (web and phone version lists; new versions need the image key) | Version history on every project asset | G-10, G-12 |
| AS7 Before and after compare | Demonstrated (page slider, one pre-rendered pair) | Absent | Absent | Working (web CompareSlider, phone BeforeAfter) | Kept; also exportable as an animation | G-12, G-19 |
| AS8 Refine with words, keep the photo | Advertised ("edit with text", no example) | Absent | Absent | Partially working (revise and refine built; image key not supplied) | Instruction edits on a kept version | G-11 |
| AS9 Room reading, design brief, moodboard in words | Absent | Advertised (brief parser; GPT-4o room reading) | Unverified (internal AI moodboards per press, 38) | Partially working (real Claude adapter; key on staging per the master plan; no live run recorded in the repo) | Feeds Studio settings and Canvas boards | G-12 (inferred) |
| AS10 Every generation is a project asset with provenance | Absent | Unverified | Absent | Partially working (`ai_runs` records provider, model, prompt version, seed, cost, data leaving India; three separate project concepts, no shared asset table) | One project spine and asset library | G-10 |
| AS11 Products matched to a design | Advertised ("pick furniture") | Absent | Advertised (shop, 38) | Partially working (product matches built; thin catalogue; image key) | Outside Track G; stays in the 38 commerce order | none (38 Phases 4 to 10) |
| AS12 Share a design by link, signed out | Advertised | Advertised (inferred from `/share/` and `/view/` paths) | Absent | Partially working (routes built, no e2e; 38 found the web link broken on 23 Nov; the proxy now keeps token case per the web audit, not re-tested) | Share links open signed out on every surface | G-03 |
| AS13 Export a design image with an AI mark | Absent | Advertised (render downloads) | Absent | Partially working (phone PNG export job; web export dialog) | Export from any project asset | G-12, G-15 |
| AS14 Professional Studio layout (web, then phone) | Absent | Advertised (standalone tools) | Absent | Partially working (web AI workspace; canvas is an image viewer only) | Professional Studio workspace | G-12 |

### 2.3 Creative Canvas

| Capability | Tazarex | TryBuildFlow | Livspace | Tatva today | Tatva target | G prompt |
|---|---|---|---|---|---|---|
| CC1 Infinite board with free placement | Absent | Absent | Unverified (moodboards per press, 38) | Partially working (phone A4 board editor, fixed size; nothing on the web) | Own scene model rendered with Konva; A4 boards migrate in as frames | G-13 (D-G-05) |
| CC2 Node workflow canvas | Absent | Demonstrated (static `/demo` canvas: Add a node, Describe it, Save, Run) | Absent | Missing | Not copied as a node editor; see section 5 | none |
| CC3 Natural-language workflow builder | Absent | Advertised ("Describe it") | Absent | Missing | Not planned | none |
| CC4 Select, multi-select, align, distribute, arrange | Absent | Unverified | Absent | Partially working (phone reducer has all of these; no web canvas) | Full list in `09_CANVAS.md` on the web | G-13 |
| CC5 Undo and redo | Absent | Unverified | Absent | Working (phone board editor) | Web canvas undo and redo | G-13 |
| CC6 Server persistence with conflict handling | Absent | Advertised (Save) | Absent | Working (phone: debounced save, retries, 409 dialog, offline copy) | `canvas_documents` and `canvas_elements` on the server | G-13 |
| CC7 Import from collections, Studio, uploads, catalogue, plans | Absent | Absent | Absent | Partially working (board item kinds: idea, product, AI design, own photo, note) | Import from every module through the asset library | G-14 |
| CC8 Interior tools (swatches, material chips, labels, notes) | Absent | Absent | Absent | Partially working (labels, notes and swatch items on the phone) | Interior board tools on the web | G-14 |
| CC9 Export PNG, JPG, PDF | Absent | Advertised (PDF report node) | Absent | Partially working (board PDF export job; switched off in production) | PNG, JPG and PDF from any canvas | G-15 |
| CC10 Comments anchored to elements | Absent | Absent | Absent | Partially working (anchored threads exist for plans only) | Comments on canvas elements | G-15 |
| CC11 Canvas versions and permissions | Absent | Absent | Absent | Partially working (board shares; no canvas versions) | Versions and role-based permissions | G-15 |
| CC12 Realtime co-editing and presence | Absent | Unverified | Unverified | Missing (polling by design) | Yjs over a small Hocuspocus service, if approved | G-16 (D-G-06) |
| CC13 Present mode | Absent | Absent | Absent | Working (phone present screen) | Kept; web present view | G-15, G-17 (inferred) |
| CC14 Canvas on the phone | Absent | Absent | Absent | Working (A4 editor, gestures, haptics) | Phone opens the new canvas documents | G-17 |

### 2.4 AI Image Generation

| Capability | Tazarex | TryBuildFlow | Livspace | Tatva today | Tatva target | G prompt |
|---|---|---|---|---|---|---|
| IG1 Photo to redesign (image to image) | Advertised | Advertised (photo to renovation) | Advertised (photoreal renders, 38) | Partially working (Gemini and OpenAI image adapters with real HTTP, never run against a live key; key not supplied) | Live runs once D-EC-03 is met; build proceeds | G-11 (D-EC-03) |
| IG2 Text to image | Absent | Advertised (text prompt to concept) | Absent | Missing (every image request needs a base image) | Text-to-image capability on the same port | G-11 |
| IG3 Plan to render | Absent | Advertised ("checked against the plan") | Advertised (38) | Partially working (`plan_render` dispatched by the worker; needs the image key) | Renders tied to a plan version | G-11 |
| IG4 Daylight and evening variants | Demonstrated (page toggle on pre-rendered stills; not stated as an app feature) | Absent | Absent | Missing | A real lighting toggle in the render view | G-11, G-19 |
| IG5 Generation record (provider, model, prompt version, seed, cost) | Unverified | Unverified | Unverified | Working (`ai_runs`, `ai_run_events`, `ai_run_outputs`) | Fields in section 10 of `10_IMAGE_ENGINE.md` on every generation | G-11 |
| IG6 AI label on every output | Absent | Unverified | Unverified | Working (`made_with_ai`, help page explains labels) | Kept on every surface, including exports and video | G-11, G-18 |
| IG7 No fake AI when unconfigured | Absent (all assets pre-rendered) | Unverified | n/a | Working ("not set up yet" states; fake adapter only in local and test) | Kept as master plan rule 5 | all |
| IG8 Photos never sent to providers that train on inputs | Unverified | Unverified | Unverified | Working (registry refuses such adapters for photo capabilities) | Kept | G-11 |

### 2.5 AI Image Editing

| Capability | Tazarex | TryBuildFlow | Livspace | Tatva today | Tatva target | G prompt |
|---|---|---|---|---|---|---|
| IE1 Masked edit (inpaint) | Absent | Absent | Absent | Missing (port supports a mask; the worker does not dispatch `room_edit`; no mask conversion) | Mask, edit and composite keeping the outside | G-11 |
| IE2 Remove one piece and re-render | Absent | Absent | Absent | Missing | Remove-object edit | G-11 |
| IE3 Tap to select a region (segmentation) | Absent | Absent | Absent | Broken (fal adapter refused for member photos because its terms allow training) | A segmentation provider that does not train on inputs | G-11 |
| IE4 Outpaint (extend the frame) | Absent | Absent | Absent | Missing | Outpaint capability | G-11 |
| IE5 Upscale | Absent | Absent | Absent | Missing (long edge capped by provider) | Upscale capability | G-11 |
| IE6 Swap a surface finish or palette | Advertised ("combine palettes") | Absent | Absent | Missing for photos (finishes work in the phone room designer) | Finish swap as a masked edit | G-11, G-12 (inferred) |

### 2.6 Animation

| Capability | Tazarex | TryBuildFlow | Livspace | Tatva today | Tatva target | G prompt |
|---|---|---|---|---|---|---|
| AN1 Before and after reveal as a clip | Demonstrated (drag slider on the page) | Absent | Absent | Missing (slider only, no clip) | Rendered reveal clip, no AI | G-19 |
| AN2 Pan and zoom over a still | Absent | Absent | Absent | Missing | Conventional pan and zoom | G-19 |
| AN3 Day to night transition | Demonstrated (two stills and a toggle) | Absent | Absent | Missing | Conventional day to night clip | G-19 |
| AN4 Animation labelled as not AI | Absent | Absent | Absent | Missing | Conventional animation labelled separately from AI video | G-18, G-19 |

### 2.7 Video

| Capability | Tazarex | TryBuildFlow | Livspace | Tatva today | Tatva target | G prompt |
|---|---|---|---|---|---|---|
| VI1 Image to video | Absent | Advertised (Kling and Kling 3.0; 5, 10 and 15 s clips) | Absent (Livspace TV is filmed editorial) | Missing (no provider, no file type, no job) | Video port with two adapters chosen after a written bake-off | G-18 (D-G-07) |
| VI2 Floor plan to walkthrough video | Absent | Advertised (poster image only) | Absent | Missing | Camera-path walkthrough from the plan | G-20 |
| VI3 Photo to renovation video | Absent | Advertised | Absent | Missing | Image to video on a kept version | G-18 |
| VI4 Brief to video | Absent | Advertised | Absent | Missing | Not planned in Track G | none |
| VI5 Submit, track, preview and download an MP4 | Absent | Unverified | Absent | Missing | Real MP4 with progress and preview | G-18 |
| VI6 Output resolution stated | Absent | Advertised (1080p walkthrough) | Absent | Missing | Resolution recorded on the asset and shown before a run | G-18 |
| VI7 Honest tutorial videos | Absent | Advertised (say where long waits are cut) | Testable (Livspace TV listings) | Missing | Product demos made from real output, with cuts declared | G-04 (inferred) |

### 2.8 Floor Plan Studio

| Capability | Tazarex | TryBuildFlow | Livspace | Tatva today | Tatva target | G prompt |
|---|---|---|---|---|---|---|
| FP1 Plan from a written brief | Absent | Advertised | Advertised (designers, 38) | Working (web, in-browser engine; switched off in production) | Kept | existing |
| FP2 Plot size and facing to plan options | Absent | Advertised (card only) | Absent | Working (site setup, generator v1 and v2, options and compare) | Kept | existing |
| FP3 2D editor: walls, doors, windows, rooms, furniture | Absent | Advertised (screenshot) | Advertised (designer canvas, 38) | Working on the web (furniture behind a flag); phone viewer read-only | Close the editor gaps | G-22 |
| FP4 Multi-floor plans | Absent | Advertised (storeys) | Absent | Working (web) | Kept | existing |
| FP5 Upload a plan image or PDF as an underlay | Absent | Advertised (PDF, JPG, HEIC; PDF needs Pro) | Absent | Working (browser only; nothing sent to the server) | Upload that feeds interpretation | G-21 |
| FP6 Plan reading with confidence per element | Absent | Advertised ("measured, read or assumed" labels) | Absent | Partially working (interpret route and Spatial capture confirmations; no confidence per element) | Confidence per element and a correction step | G-21 |
| FP7 DWG and DXF import | Absent | Advertised (80 MB cap, conversion report) | Absent | Missing (DXF export only) | DXF import; DWG through conversion if decided | G-21 |
| FP8 Review gate before export or sharing | Absent | Advertised (Structura gates; correct-your-drawing step) | Absent | Partially working (Spatial capture confirm step) | Gate before any estimate or export is shared | G-21, G-23 |
| FP9 Vastu check as you edit | Absent | Advertised | Advertised (Vastu blocks and magazine, 38) | Working (web; phone only inside the gated viewer) | Kept | existing |
| FP10 Building rule checks | Absent | Absent | Absent | Working (web) | Kept | existing |
| FP11 Sun, circulation and ventilation overlays | Absent | Absent | Absent | Partially working (six Spatial panels behind flags; no Spatial e2e test) | Finish Spatial surfaces | G-22 |
| FP12 Elevation sheets | Absent | Advertised (Pro and Studio) | Unverified | Missing (no elevation sheet named in the audits) | Not in Track G; candidate after G-23 | none (inferred) |
| FP13 Structural package | Absent | Advertised (Structura) | Absent | Missing | Not copied; see section 5 | none |
| FP14 Plan exports SVG, PNG, DXF, PDF, project file | Absent | Advertised (DXF, PDF, SVG, PNG) | Advertised (drawings, 38) | Working (browser exports, architect pack ZIP, server drawing sheets) | Professional export set | G-23 |
| FP15 IFC4 export | Absent | Advertised (IDS-validated IFC) | Absent | Missing | IFC4 from the plan scene with `web-ifc` in the worker | G-23 (D-G-08) |
| FP16 Quantities (BOQ) | Absent | Advertised (IS 1200 take-off) | Advertised (38) | Working (quantities only, by room and trade) | BOQ spreadsheet export | G-23 |
| FP17 Rupee estimate with a named rate source | Absent | Advertised ("live regional pricing"; sample at CPWD DSR rates) | Advertised (calculators, 38) | Partially working (staff rate cards; display waits for an approved rate source) | Rate source and assumption shown per line once allowed | G-23 (display gated D-EC-0601) |
| FP18 Share a plan link signed out | Absent | Advertised (viewer link) | Absent | Partially working (plan shares built; 38 found the web link broken) | Opens signed out | G-03 |
| FP19 Input hygiene tips before upload | Absent | Advertised (title floors, name rooms, prefer DWG) | Absent | Missing | Two or three tips on the upload step | G-21 (inferred) |

### 2.9 3D

| Capability | Tazarex | TryBuildFlow | Livspace | Tatva today | Tatva target | G prompt |
|---|---|---|---|---|---|---|
| 3D1 In-browser 3D view of the home | Absent (separate scanner app) | Advertised (no GPU, no credits) | Advertised (38) | Working (web `View3D` on three.js, isometric fallback) | Close 3D gaps | G-22 |
| 3D2 First-person walkthrough in the browser | Absent | Advertised | Unverified | Missing (not named in the web audit) | Walk mode feeding camera paths | G-20, G-22 (inferred) |
| 3D3 Phone 3D viewer | Absent | Absent | Unverified | Partially working (SVG isometric only) | Light 3D viewer with touch orbit | G-22 (gated F-7) |
| 3D4 glTF or GLB export | Absent | Absent (GLB not mentioned) | Absent | Partially working (engine `export-gltf.ts`; no screen uses it) | Export from the plan | G-23 (inferred) |
| 3D5 Camera-path render to video | Absent | Advertised ("camera follows the plan's doors") | Absent | Missing | Browser capture first; Blender later | G-20 (Blender gated F-8) |
| 3D6 Product 3D models in the scene | Absent | Absent | Unverified | Partially working (staff 3D slots on catalogue products) | Catalogue models placeable in plans | G-22 (inferred) |

### 2.10 Furniture and Material Library

| Capability | Tazarex | TryBuildFlow | Livspace | Tatva today | Tatva target | G prompt |
|---|---|---|---|---|---|---|
| FM1 Product catalogue browse and search | Absent | Absent | Advertised (shop categories linked from listings) | Partially working (web unlinked, thin data, off in production; phone behind a flag) | Import into Canvas and Studio | G-14 |
| FM2 Product detail with size provenance | Absent | Absent | Unverified | Working (sizes with provenance, city availability, supplier) | Kept | existing |
| FM3 Prices on products | Absent | Absent | Advertised (38) | Missing by decision (D-EC-0601) | Outside Track G | none |
| FM4 Cart and checkout | Absent (trust copy only) | Absent | Advertised (38) | Missing (one unused cart component on the phone) | Outside Track G (38 commerce) | none |
| FM5 Finish library with swatches and maps | Absent | Absent | Advertised (finish offering pages, not fetched) | Working (finishes with family, tone, swatch and licensed maps; staff screens) | Finishes as Canvas and Studio assets | G-14 |
| FM6 Material vocabulary as a facet | Absent | Absent | Demonstrated (rich vocabulary, only inside titles and articles) | Partially working (material facet; finish facet missing) | Material and finish facets | G-05 |
| FM7 Furniture placement in a 2D layout | Advertised | Advertised (plan editor) | Advertised (38) | Partially working (web layer behind a flag; phone room designer behind a flag) | Kept; catalogue-backed | G-22 (inferred) |
| FM8 Written permissions for supplier images | Absent | Absent | Unverified | Working (source permissions with display, transform, AI training switches) | Kept; reused by collections | G-06 |
| FM9 Ask the supplier | Absent | Absent | Absent | Working | Kept | existing |

### 2.11 Professional Workspace

| Capability | Tazarex | TryBuildFlow | Livspace | Tatva today | Tatva target | G prompt |
|---|---|---|---|---|---|---|
| PW1 Professional profile with verification | Absent | Absent | Absent (designers assigned, 38) | Working (phone onboarding and verification; public web profile) | Kept | existing |
| PW2 Portfolio pages | Absent | Advertised (community section) | Advertised (about 223 portfolio URLs, sitemap count) | Working | Portfolios feed collections with consent | G-06, G-09 |
| PW3 Templates shelf named "X to Y" | Absent | Demonstrated (six template cards with steps and time estimates) | Absent | Missing | Named entry points over existing engines (inferred) | G-12, G-21 (inferred) |
| PW4 Plan review by a professional | Absent | Absent | Advertised (38) | Working behind flags (off until counsel reads the wording) | Kept | existing |
| PW5 AI drafts for professionals | Absent | Absent | Unverified (38) | Partially working (fake adapter only; capabilities off) | Kept on the AI port | existing |
| PW6 Plans priced per role | Absent | Advertised (Starter for one architect, Pro, Studio) | Absent | Missing | Credits and plans | G-24 |
| PW7 Messaging with homeowners | Absent | Absent | Advertised (38) | Working on the phone (text, polling); missing on the web | Unchanged in Track G | none |
| PW8 Consultation booking | Absent | Advertised (book a demo) | Advertised (38) | Missing | Outside Track G (38) | none |

### 2.12 Project Management

| Capability | Tazarex | TryBuildFlow | Livspace | Tatva today | Tatva target | G prompt |
|---|---|---|---|---|---|---|
| PM1 One project with tabbed results and a status | Absent | Advertised (Plan, Model, Take-off, Walkthrough tabs; "Ready") | Advertised (project stages, 38) | Partially working (home projects, workspace projects and plan projects are separate) | One project spine; module tabs on one record | G-10 (D-G-04) |
| PM2 Project members and roles | Absent | Unverified | Advertised (38) | Working (plan members and sharing projects) | Shared by every module | G-10 |
| PM3 Home project steps and checklist | Absent | Absent | Advertised (38) | Working (web projects; phone partly) | Kept | existing |
| PM4 Project record with estimates and events | Absent | Absent | Advertised (38) | Working behind a flag | Kept | existing |
| PM5 Site visit measurements | Absent | Absent | Advertised (38) | Partially working (phone screen behind the viewer gate) | Unchanged in Track G | none |
| PM6 Milestones, payments, invoices | Absent | Absent | Advertised (38) | Missing | Outside Track G (38) | none |
| PM7 Export the whole project | Absent | Advertised ("Deliver" step) | Absent | Partially working (architect pack for plans only) | Project export bundle | G-10, G-23 (inferred) |

### 2.13 Website and conversion

| Capability | Tazarex | TryBuildFlow | Livspace | Tatva today | Tatva target | G prompt |
|---|---|---|---|---|---|---|
| WC1 Home page that explains the product | Demonstrated (one cinematic scene, all pre-rendered) | Testable (product pages, film posters) | Testable | UI-only (one sentence, unchanged since 1 Oct 2026) | Editorial home with real product output | G-04 (D-G-01) |
| WC2 Navigation to every live feature | Absent (single page) | Testable | Testable (mega menu) | Missing (features reachable by typed URL only) | Links to every live feature | G-03 |
| WC3 One page per product | Absent | Testable (`/features/*`) | Testable | Missing | Product pages | G-04 |
| WC4 Cheap interactions that explain (toggle, slider) | Demonstrated | Absent | Absent | Missing on the website | Same two interactions, built on real output | G-04 |
| WC5 Social proof | Advertised (4.9 stars and "thousands", contradicted by one 1.0 rating on the US store) | Advertised (testimonials; Product Hunt zero reviews) | Advertised (trust strip claims, not verified) | Missing | Only figures that link to a source | G-04 |
| WC6 Pricing page with price next to the trial | Advertised (price in one card, away from the "no charge" panels) | Testable | Absent | Missing | Price and trial promise in the same block | G-04, G-24 |
| WC7 Lead or consultation capture | Absent | Advertised (book a demo) | Testable (quote and consultation buttons; modal inferred) | Working (`POST /leads` for the separate website) | Kept; onboarding on the new site | G-04 |
| WC8 Web sign-in | Absent (App Store exit) | Advertised (Google OAuth, email and password) | Advertised (phone sign-in, 38) | Partially working (phone code sign-in behind `WEB_MEMBER_SIGNIN`) | One sign-in across the site | G-04 |
| WC9 App store links | Demonstrated (one OneLink, App Store only) | Absent | Unverified | UI-only (badges hidden until store URLs exist) | Shown once listings exist | G-04, G-28 (inferred) |
| WC10 Hindi and regional languages | Advertised (16 languages, Hindi buried in a footer list) | Absent | Absent | Missing (no Devanagari font on web or phone; PDFs only) | Hindi surfaced where homeowners first look | G-01, G-04 (inferred) |
| WC11 Crawlable sitemaps split by category | Absent | Demonstrated (22-URL sitemap) | Demonstrated (with hygiene problems: raw spaces, missing listings) | Partially working (professional sitemaps; indexing off) | Per-category sitemaps under an index | G-07 |
| WC12 Responsive images and art direction | Unverified | Unverified | Demonstrated (CDN widths, mobile art in names) | Missing (no `next/image`; 33 plain image tags) | Image pipeline on the web | G-03 |
| WC13 Web error reporting | Unverified | Demonstrated (Sentry named in privacy page) | Unverified | Missing (no Sentry in the web app) | Web errors reach Sentry | G-03 |
| WC14 One design system across site and apps | Unverified | Unverified | Unverified | Partially working (tokens enforced; five primitive sets; marketing site does not use the tokens; light only) | One primitive set, one icon registry, dark tokens shipped off | G-01, G-02 (D-G-09) |
| WC15 Custom icon set and brand marks | Absent | Absent | Absent | Partially working (199 Lucide names, no registry, PNG brand marks) | Tatva icon registry and vector marks | G-02 |

### 2.14 Pricing and credits

| Capability | Tazarex | TryBuildFlow | Livspace | Tatva today | Tatva target | G prompt |
|---|---|---|---|---|---|---|
| PC1 Free tier | Advertised (3 day trial) | Advertised ("free tier forever"; allowance not published) | n/a | Missing (nothing is charged) | Free viewing and editing; metered generation | G-24 (D-G-10) |
| PC2 Credit cost per operation, published | Absent | Testable (pricing table read) | Absent | Missing | Credits per capability priced from real run costs | G-24 |
| PC3 Price shown before a run | Absent | Advertised | Absent | Partially working (cost reserved internally before a run; not shown to members) | Price shown before every metered run | G-24 |
| PC4 Refund when a run returns nothing | Absent | Advertised (results with warnings stay charged) | Absent | Partially working (quota returned when nothing is stored; no member credits) | Same rule for credits, stated in pricing copy | G-24 |
| PC5 Weekly auto-renew framed as free | Testable (USD 7.99 per week after 3 days) | Absent | Absent | Missing | Never; see section 5 | none |
| PC6 Top-ups that do not expire | Absent | Advertised | Absent | Missing | Top-ups once payments exist | G-24 (gated MVP-D-002) |
| PC7 Payment gateway | Absent (App Store bills; "Secured by Stripe" text only) | Advertised (Razorpay, Stripe) | Advertised (38) | Missing | Gateway behind a port | G-24 (gated MVP-D-002) |
| PC8 Platform spend cap and per-member quota | Unverified | Advertised (rate limits, no figures) | Unverified | Working (monthly AI envelope, per-capability quota, envelope reservation) | Kept under credits | G-24 |
| PC9 Refund policy page | Testable (48 h, 14 days, two payments) | Testable (no prorated refunds) | Unverified | Missing (legal pages assumed on the separate website) | Published with pricing | G-04, G-24 (inferred) |

### 2.15 Admin and content

| Capability | Tazarex | TryBuildFlow | Livspace | Tatva today | Tatva target | G prompt |
|---|---|---|---|---|---|---|
| AC1 Collections curation and moderation | Absent | Absent | Unverified | Partially working (Studio categories, library, ideas moderation; no collections admin) | Create, curate and moderate collections | G-06 |
| AC2 Ingestion with licence dry run | Absent | Absent | Unverified | Working (library imports and catalogue ingestion) | Reused for collections | G-06 |
| AC3 Takedown requests with clocks | Absent | Absent | Unverified | Working | Kept | existing |
| AC4 AI provider and route settings in the console | Absent | Absent | Unverified | Partially working (features page read only; changes by CLI) | Manage providers in the console | G-25 |
| AC5 AI run monitoring | Absent | Absent | Unverified | Working (read only) | Monitor image, video and plan runs | G-25 |
| AC6 Homepage curation | Absent | Absent | Unverified | Missing | Staff curate the homepage | G-25 |
| AC7 People and account actions | Absent | Absent | Unverified | Working (people search, record reads with a reason, suspend) | Kept; user management screens | G-25 |
| AC8 Queue observability and failure alerts | Absent | Advertised (Sentry) | Unverified | Partially working (no metrics, no dead-letter, no worker health check) | Observable queues; failures alert | G-26 |
| AC9 Environment-aware links and a link check | Unverified | Unverified | Absent (staging-host links in production pages) | Partially working (hard-coded staging hosts in scripts) | Link check in CI | G-26 |
| AC10 Stated image retention | Advertised (uploads deleted after 60 s, results after 600 s) | Advertised (24 months versus 120 days, inconsistent) | Unverified | Partially working (retention jobs exist; no public figure) | A true, job-enforced figure in the privacy copy | G-26, G-04 (inferred) |
| AC11 Append-only audit log of staff actions | Unverified | Unverified | Unverified | Working | Kept | existing |
| AC12 Staff analytics | Absent | Unverified | Unverified | Missing (events collected; no console page) | Usage and funnel views | G-25 |

## 3. Where Tatva leads

These rows are Working or Partially working at Tatva and Absent, Unverified or only Advertised at all three references. Each is a lead in code, not yet in front of the public, because production has every switch off and the website does not link to them (WC1, WC2).

1. **Floor plan engine for Indian homes** (FP1, FP2, FP4, FP9, FP10, FP14, FP16). A working browser plan generator, multi-floor editor, Vastu, building rule checks, quantities and DXF export. TryBuildFlow advertises most of this; only Tatva's runs and is tested (45 Plan Studio e2e specs per the web audit).
2. **Spatial intelligence** (FP11). Sun path, circulation and ventilation overlays and a capture-and-confirm gate exist at no reference.
3. **Honest AI plumbing** (IG5 to IG8, PC8). Every run records provider, model, prompt version, seed, cost estimate and whether data left India; providers that train on inputs are refused for photos; no fake AI ships outside local and test; spend is capped. None of the references show this.
4. **Rights and licensing** (DD18, FM8, AC2, AC3). Content licences, supplier permissions with an AI training switch, licence dry runs and takedown clocks. Livspace's analysis says its own images may not be copied; Tatva's collections will start with recorded rights.
5. **Professional trust layer** (PW1, PW4). Verified professional profiles and plan review exist at no reference; Livspace assigns its own designers.
6. **Phone canvas** (CC5, CC6, CC14). A gesture editor with undo, offline copy and conflict handling, ahead of any reference.
7. **Product data with provenance** (FM2, FM5). Sizes carry their provenance and finishes carry licensed maps.

## 4. Where Tatva lags

1. **Front door** (WC1 to WC4, WC12, WC13). A one-sentence home page, no navigation, no product pages, no image pipeline and no web error reporting. Every reference has a working front door. Fixed by G-03 and G-04.
2. **Collections depth** (DD1 to DD3, DD7, DD10, DD16). Livspace's 28 categories, child collections, BHK homes, spec blocks and magazine have no Tatva equivalent yet. Tatva can exceed it on filters, style, colour and material (DD4 to DD9), where Livspace is Absent. G-05 to G-09.
3. **Image AI in production** (IG1 to IG3, AS3, AS4, AS8). Built but never run against a live image key (D-EC-03). G-11 builds; live runs wait on the key.
4. **Image editing** (IE1 to IE5). Masked edit, remove, segmentation, outpaint and upscale are missing or blocked. G-11.
5. **Video and animation** (VI1 to VI6, AN1 to AN4). No video code at all; TryBuildFlow advertises four video templates. G-18 to G-20.
6. **Web canvas** (CC1, CC4, CC7 to CC11). The phone has a board editor; the web has none. G-13 to G-15.
7. **One project** (PM1, AS10). Three separate project concepts; TryBuildFlow's single tabbed result is the clearer model. G-10.
8. **Interchange formats** (FP7, FP15, 3D4). No DWG or DXF import, no IFC4, glTF only in the engine. G-21, G-23.
9. **Credits and pricing** (PC1 to PC4, PC6, PC7). Nothing is metered for members and no payment exists. G-24, with payments gated on MVP-D-002.
10. **Languages** (WC10). No Devanagari font in either app. G-01 and G-04 (inferred).

## 5. Deliberately not copied

| Pattern | Seen at | Why Tatva does not copy it |
|---|---|---|
| Fake checkout theatre ("Get Free Version Now", "You're All Set!") that activates nothing and ends at the App Store | Tazarex | Misleads the visitor and invites review damage (`TAZAREX_ANALYSIS.md` section 10) |
| Weekly auto-renew framed as free | Tazarex (USD 7.99 per week after 3 days) | Invites chargebacks and store review damage in India; Tatva shows price and trial together (PC5, WC6) |
| Unsourced social proof | Tazarex (4.9 stars against one 1.0 rating); Livspace trust strip claims unverified | Tatva quotes only figures it can link to (WC5) |
| Trust badges on a page that takes no payment | Tazarex ("Secured by Stripe", Face ID) | Teaches visitors to distrust the rest of the page |
| Unlabelled AI or pre-rendered images presented as product output | Tazarex (every asset pre-rendered, no labels) | Every Tatva AI output carries a label and the home page shows real output (IG6, WC1) |
| Unnamed styles with no gallery | Tazarex | A buyer cannot judge taste before paying (AS3) |
| Listings with no filters or sort | Livspace (none anywhere in Design Ideas) | Filters and sort with counts on every listing (DD8, DD9) |
| Free-text listing queries that leak categories and fall back to "10000 results" | Livspace | Listings driven by explicit taxonomy; empty states; unknown slugs return 404 (DD19) |
| Hard-coded "N+" counts that disagree | Livspace | Counts computed from the index (DD2) |
| Staging-host links on production pages | Livspace (`stage2.livspace.com`) | Environment-aware links and a CI link check (AC9) |
| Copying Livspace images, titles, FAQ answers or card copy | Livspace | Rights rules; only the information architecture is studied (`LIVSPACE_COLLECTIONS_ANALYSIS.md` section 1) |
| A node graph editor as the homeowner's main surface | TryBuildFlow | Homeowners need named templates and Studio, not wiring; the "X to Y" naming is adopted without the graph (CC2, CC3, PW3) |
| A structural design package | TryBuildFlow (Structura) | Needs an engineer's liability and inputs Tatva does not hold; no design code is named by the vendor (FP13) |
| Inconsistent data retention statements | TryBuildFlow (24 months versus 120 days) | One stated, job-enforced figure (AC10) |
| One privacy policy shared across unrelated apps; advertising identifiers in a home photo app | Tazarex | Tatva's policy covers Tatva's data only; minimal identifiers (inferred DPDP point, not a legal opinion) |
| Stale hand-edited facts (53.74 MB versus 565.2 MB) | Tazarex | Figures sourced from the build, not typed by hand |
