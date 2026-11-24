# TryBuildflow (trybuildflow.in): reference analysis

## 1. Purpose, date, method and limits

**Purpose.** A read-only study of an Indian AEC (architecture, engineering and construction) AI workflow product, kept as a reference for Tatva's Plan Studio, BOQ engine, exports and Spatial Intelligence work.

**Date of study.** 23 November 2026. Document written 24 November 2026.

**Method.** WebFetch of public pages only, plus WebSearch for third party descriptions. No login, no account created, no robots-disallowed path fetched. One call to `/dashboard/templates` was issued by mistake and was blocked by the permission system before any request went out.

**Marking convention.** [FACT] seen on a page; [INFER] inference from what was seen; [UNVERIFIED] could not be checked without an account.

**Limits.**

- WebFetch converts pages to text. Script tags, build IDs, SDK loaders, iframe and video sources were not visible. Stack claims in section 9 are inferences.
- Per-node inputs and outputs, the real progress UI, result review screens, upload limits beyond 80 MB, render resolution, free tier credit allowance, annual prices and output quality are all [UNVERIFIED].
- Sample figures on the site (23 walls, 1,240 items, Rs 4,12,402) are the vendor's marketing samples, not independent data.
- Web search found no independent reviews. Product Hunt shows zero reviews.

## 2. Operator and positioning

- Legal entity (from /refund-policy and /terms): GENAI DATA SOLUTIONS PRIVATE LIMITED. Footer says "Made in Bengaluru"; /contact gives Berlin, Germany, with CET hours. Product Hunt maker: Rutik Erole. The location inconsistency is noted in section 10.
- Payment processors named in copy: Razorpay (UPI, cards, net banking) and Stripe (international cards).
- Version badge "TryBuildflow 2.1". Headline [FACT, paraphrased]: describe the building and the tool draws the rest. Pitch: text or a drawing in; editable plan, IFC model, priced bill of quantities and walkthrough out.
- Audience named: architects, engineers, BIM managers, AEC consultants, quantity surveyors. Plans are per role (Starter "for one architect", Pro "for practices shipping weekly", Studio "for studios"). Contractors, developers and homeowners are not named as segments. Enterprise is handled by "Book a demo" and a contact line only.
- Support: WhatsApp link with an Indian number, LinkedIn, Instagram.

## 3. Product architecture

### 3.1 Three entry points to one engine [FACT]

1. **Templates.** Cards with difficulty, step count, time estimate and a one-click "Use Template Free" button (links to /register).
2. **Standalone tools.** Floor plan, 3D model, Elevations, Quantities, Renders as single-purpose screens (footer links to /dashboard/*, not fetched).
3. **Canvas.** Node editor for power users, with "Describe it" turning a plain English request into a wired workflow.

### 3.2 Node canvas [FACT unless marked]

- /demo shows a canvas titled "Untitled Workflow" with toolbar: Add a node, Describe it, Save, Run; zoom control at 100%; keyboard controls (Enter or Space to select, arrow keys to move, Delete, Escape).
- /workflows says "24+ AI nodes"; the Product Hunt launch comment says 31 AEC-specific nodes plus natural language workflow generation. [INFER] The count grew between launch and now, or the two pages count differently.
- [INFER] The keyboard help text matches React Flow (xyflow) defaults, so the canvas is probably built on it. Not confirmed from source.
- Template pages state node and connection counts (for example 3 nodes / 2 connections, 6 nodes / 6 connections) but do not name ports. Per-node inputs and outputs are [UNVERIFIED].

### 3.3 The 14 named nodes, grouped by role

Names are [FACT] from /workflows; grouping is [INFER].

| Role | Nodes |
|---|---|
| Inputs | Text Prompt, Image Upload, Brief Upload, Building Data |
| Parsers and analysers | Brief Parser, Brief Analyzer, Floor Plan Analyzer |
| Generators | Massing Generator, 3D Model Builder, Render Generator, Video Generator |
| Compilers and exporters | IFC Compiler, IFC Export, PDF Report |

### 3.4 Execution model

- [FACT] Jobs run server-side; the browser only downloads results (nothing to install, per /tutorials FAQ).
- [FACT] Credits are charged per AI step and the price is shown before a run starts. Viewing, editing and saving workflows costs nothing; only AI generation steps consume credits. Workflow runs are unlimited on paid plans.
- [FACT] Failed jobs that return nothing refund credits automatically; delivered results with warnings stay charged.
- [FACT] The walkable 3D preview needs no GPU and no credits.
- [FACT] Time estimates per template range from about 10 s to about 4 min; the home page claims about 6 min average for the full pipeline.
- [INFER] An asynchronous job queue with per-step metering and a result page per job. The /share/ and /view/ paths in robots.txt and the "viewer link" output of the IFC template suggest a public result viewer. Progress UI: [UNVERIFIED], no page shows it.

### 3.5 Result object [FACT]

One project with tabs Plan, Model, Take-off, Walkthrough and a status label ("Ready"). The home page's four-step summary is Upload, Read (walls, doors, windows, rooms, storeys), Model (IFC plus IS 1200 pricing), Deliver.

## 4. Workflow demos and templates

### 4.1 The seven demos on /workflows [FACT]

| # | Demo | Category | Length | Node chain |
|---|---|---|---|---|
| 1 | Text Prompt to Concept Building (featured) | Concept Design | 1:32 | Text Prompt, Brief Analyzer, Massing Generator |
| 2 | 2D Floor Plan to Interactive 3D Model (featured) | Floor Plans | 2:45 | Image Upload, Floor Plan Analyzer, 3D Model Builder |
| 3 | 2D Floor Plan to 3D Video Renderings | Visualization | 1:58 | Image Upload, Floor Plan Analyzer, Render Generator, Video Generator |
| 4 | IFC Exporter | Data & Export | 1:20 | Building Data, IFC Compiler, IFC Export |
| 5 | PDF Brief to 3D Rendered Video (featured) | Full Pipeline | 3:15 | Brief Upload, Brief Parser, Brief Analyzer, Massing Generator, Render Generator, Video Generator |
| 6 | Text Prompt to IFC | Data & Export | 1:45 | Text Prompt, Brief Analyzer, Massing Generator, IFC Export |
| 7 | Platform Introduction | Full Pipeline | 4:30 | Text Prompt, Brief Analyzer, Massing Generator, Render Generator, Video Generator, PDF Report, IFC Export |

Filters: All, Concept Design, Floor Plans, Visualization, Data & Export, Full Pipeline. A "Built by the community" section carries a "Share your work" CTA.

### 4.2 The six templates on /templates [FACT]

| # | Template | Inputs | Process (as stated) | Outputs | Difficulty | Time |
|---|---|---|---|---|---|---|
| 1 | Brief to Video Walkthrough | PDF, DOCX or TXT brief | Parse brief, generate video | Parsed brief text; 5 s exterior and 10 s interior walkthrough | Simple, 3 nodes | about 3 min |
| 2 | Floor Plan to Render + Video Walkthrough | 2D plan image (scan, screenshot or export) | GPT-4o reads rooms; AI renders exterior and interior; Kling animates | Room-by-room analysis; exterior render; interior render; 10 s MP4 | Intermediate, 5 nodes | about 4 min |
| 3 | IFC Model to BOQ Cost Estimate | IFC file plus location (country, state, city) | Market price research; geometry take-off; IS 1200 estimate with "live regional pricing" | Prices with sources; quantities by element category; BOQ with unit prices in local currency; XLSX or CSV; material / labour / equipment split | Intermediate, 6 nodes | about 120 s |
| 4 | Plot to Floor Plan Options | Plot size and facing | Fit house types after setbacks | House types from 1 RK to 4 BHK and G+1 duplexes, several plans each; any plan opens in the editor | Simple, 3 nodes | about 10 s |
| 5 | Building Photo to Renovation Video | Building photo(s) | GPT-4o analyses style, materials, typology; Kling 3.0 generates | Analysis plus 15 s MP4 of the renovated building | Simple, 3 nodes | about 4 min |
| 6 | Revit (via IFC) / DWG / DXF to IFC | DWG, DXF or IFC up to 80 MB; Revit only via IFC export | "v2 engine": APS/ODA conversion, BuildingModel, IFC builder, IDS validation | IDS-validated IFC (download plus viewer link); conversion report with grade, converter used, element counts | Simple, 3 nodes | 1 to 3 min |

No credit cost is shown on template pages. Template 4 has no detail page in the sitemap.

## 5. Capability by capability, with evidence URL

- **Floor plan generation from text.** [FACT] Written brief in, plan out; "Plot to Floor Plan Options" template. Evidence: https://trybuildflow.in/features/floor-plan and https://trybuildflow.in/templates
- **Drawing interpretation.** [FACT] Detects walls, doors, windows, rooms, storeys from DWG, DXF, IFC4, PDF, JPG, HEIC. Starter reads IFC/DWG/DXF only; Pro adds PDF, photos, sketches, text briefs. Evidence: https://trybuildflow.in/ and https://trybuildflow.in/pricing
- **2D plan editor.** [FACT] Browser canvas for walls, doors, windows, furniture; room schedule and Vastu check update as you edit; export DXF, PDF, SVG, PNG. Evidence: https://trybuildflow.in/
- **3D model and IFC4.** [FACT] IFC4 with hosted doors and windows, rooms, storeys; floor-by-floor preview; first-person browser walkthrough; .ifc download. Evidence: https://trybuildflow.in/features/3d-model
- **DWG/DXF conversion.** [FACT] DWG, DXF or IFC to IDS-validated IFC, 80 MB cap, conversion report. Evidence: https://trybuildflow.in/templates/revit-via-ifc-dwg-dxf-to-ifc
- **BOQ to IS 1200.** [FACT] Take-off in Excel, PDF, CSV; masonry, concrete, plaster, flooring, fixtures, stairs; sample lines at CPWD DSR 2023-24 rates; sample subtotal Rs 4,12,402 (vendor sample). Evidence: https://trybuildflow.in/templates/ifc-model-to-boq-cost-estimate
- **Rendering.** [FACT] Photoreal renders described as checked against the plan; top-down 3D render and room views. Evidence: https://trybuildflow.in/features/3d-render
- **Video walkthrough via Kling.** [FACT] 1080p walkthrough, camera follows the plan's doors; template videos of 5 s, 10 s and 15 s generated by Kling and Kling 3.0. Evidence: https://trybuildflow.in/templates/floor-plan-to-render-to-video-walkthrough
- **Elevations with provenance labels.** [FACT] IFC, DWG, DXF in; sheets where each height is labelled measured, read from drawing or assumed; correct and redraw; Pro and Studio; shop drawings per wall. Evidence: https://trybuildflow.in/features/elevations
- **Structura.** [FACT] Drawing to structural package reviewed at gates; add voids, loads, stiff walls, bracing; includes BOQ; columns, beams, footings; needs engineer's layout plus design and soil reports. No design code named. Evidence: https://trybuildflow.in/features/structura
- **Exports.** [FACT] DXF, PDF, SVG, PNG (plan); .ifc (model); XLSX, CSV, PDF (BOQ); MP4 (video); PDF and CAD files (elevations). GLB is not mentioned anywhere. [INFER] The in-browser viewer loads IFC or an internal mesh.
- **Vastu check.** [FACT] Updates as you edit in the plan editor. Evidence: https://trybuildflow.in/

## 6. Input and output systems

- **Accepted inputs [FACT]:** DWG, DXF, IFC (IFC4), PDF, JPG, HEIC, DOCX, TXT, PNG and screenshots, site photos, plain text, CSV (listed in the pricing FAQ). Starter: IFC/DWG/DXF only; PDF, photo, sketch and text need Pro.
- **Size limits [FACT]:** 80 MB for DWG/DXF/IFC on the conversion template. No other limits published. Terms mention rate limits without figures.
- **Resolutions [FACT]:** 1080p walkthrough. Render image resolution not stated. Video lengths 5 s plus 10 s, 10 s, 15 s.
- **Delivery [FACT]:** download from the browser; IFC download plus a viewer link; in-browser IFC viewer and first-person walkthrough. [INFER] /share/ and /view/ in robots.txt are the public result-sharing routes.
- **Provenance reporting [FACT]:** conversion report with grade, converter used and element counts; every elevation height labelled measured, read or assumed; tutorials say the tool reports what it measured and what it assumed; renders described as checked against the plan; results may carry warnings and remain charged.
- **Data handling [FACT]:** TLS 1.3, encrypted at rest, isolated containers (pricing FAQ); files deletable per job; 24 months inactivity then deletion with 30 and 7 day emails (privacy), while terms say deactivation after 120 days (inconsistent); users keep IP in uploads and outputs; Sentry receives name, email and user ID on errors.

## 7. Pricing and credits

All figures INR from https://trybuildflow.in/pricing unless noted. Monthly and annual billing are offered; annual prices are not shown. Cancel any time, access until period end, no prorated refunds.

### 7.1 Plans

| Plan | Price per month | Credits | Effective per credit | Upload formats | Notes |
|---|---|---|---|---|---|
| Free | Rs 0 | Not published | n/a | Not stated | "Free tier forever", no card needed; paid tools need a plan |
| Starter | Rs 1,499 | 3,000 | Rs 0.50 | 3 (IFC, DWG, DXF) | "For one architect"; renders cost credits; no rollover |
| Pro (most popular) | Rs 3,499 | 7,500 | Rs 0.47 | 7 (adds PDF, photo, sketch, text brief) | Adds DWG/DXF to IFC, BOQ, shop drawings, full-tour video, Structura; no rollover |
| Studio | Rs 8,999 | 20,000 | Rs 0.45 | 7 | Concept renders free and unlimited; rollover capped at one cycle; +10% credits on top-ups |

Upgrade deltas shown on the page: Starter to Pro +Rs 2,000 per month; Pro to Studio +Rs 5,500 per month. Top-up packs exist; pack credits do not expire, plan credits expire at period end. No Enterprise tier is priced.

### 7.2 Credit cost per operation

| Operation | Credits |
|---|---|
| Concept render | 100 |
| BOQ takeoff | 200 |
| Quantity take-off | 250 |
| 3D model | 300 |
| Video walkthrough | 500 |
| Shop drawings | 500 |

Floor plan generation, IFC conversion and Structura costs are not listed.

### 7.3 Worked example (arithmetic on listed figures, not a published price)

One full pipeline of 3D model (300) + concept render (100) + BOQ takeoff (200) + video walkthrough (500) = 1,100 credits. At the Starter effective rate that is about Rs 550. Starter's 3,000 credits would cover roughly 2 such runs a month, Pro's 7,500 about 6, Studio's 20,000 about 18. These are estimates derived from the table above; Buildflow does not publish them.

## 8. Interaction patterns worth adopting

Tatva already has Plan Studio, DXF export, a BOQ engine, a Vastu engine and Spatial Intelligence confirmations. Each pattern below names where it would land.

1. **Three entry points to one engine.** Templates for first-timers, standalone tools for one job, a canvas for power users. Why it matters: homeowners and professionals need different doors to the same Plan Studio engine; Tatva's professional console could gain a "templates" shelf without touching the homeowner flow.
2. **Input-to-output naming.** Every workflow is named "X to Y" and the name is the contract. Why: Tatva's Spatial Intelligence jobs (plan upload to confirmations, confirmations to snapshot PDF) would be clearer to a founder and a homeowner under the same convention.
3. **Price before run, refund on failure.** Credit cost is shown before a job starts; a job that returns nothing refunds itself; a result with warnings stays charged and the FAQ says so. Why: if Tatva meters renders or BOQ runs, this is the fair rule set, and it belongs in the job queue and the pricing copy together.
4. **Provenance labels on every output.** Measured, read from drawing or assumed on each height; a conversion grade and element counts. Why: this is the same idea as Tatva's Spatial Intelligence confirmations and should extend to the Spatial Snapshot PDF and BOQ lines (which rate source, which assumed quantity).
5. **Review gates.** Structura releases the package only after the user approves each stage; the 3D model flow has an explicit "correct the result on your own drawing" step. Why: Tatva's upload-plan-confirm flow already has this shape; the BOQ engine should adopt a gate before export so a homeowner never shares an unreviewed estimate.
6. **Tabbed result object.** One project with Plan, Model, Take-off, Walkthrough tabs and a status. Why: a Tatva project screen could present Plan Studio, Vastu report, BOQ and Snapshot as tabs on one record instead of separate screens.
7. **Plan-gated previews.** Lower plans see a locked preview of the take-off rather than nothing. Why: Tatva's free homeowner tier can show a blurred BOQ total to motivate upgrade or a professional handoff.
8. **Free viewer, metered generation.** 3D preview and walkthrough cost nothing; only generation is charged. Why: Tatva's DXF and PDF exports and plan viewing should remain free so that reviewing never costs the homeowner.
9. **Input hygiene tips.** Title each floor and name each room because the parser reads those words; prefer DWG/DXF over PDF or photo. Why: Tatva's plan upload screen should show the same two or three tips before the upload button.
10. **Honest tutorial note.** Videos use real screens and say where long waits are cut. Why: Tatva's TestFlight walkthrough videos for the founder and later for homeowners should follow the same rule.

Progress display while a job runs is [UNVERIFIED]; no public page shows it.

## 9. Technology clues

- **Front end:** [FACT] robots.txt states the site is client-rendered in the Next.js style and deliberately allows /_next/. [UNVERIFIED] Next.js version.
- **Canvas:** [INFER] React Flow (xyflow), from the default keyboard help text.
- **Media storage:** [FACT] one image served from a Cloudflare R2 public bucket (pub-27d9a7371b6d47ff94fee1a3228f1720.r2.dev). [INFER] R2 holds generated media.
- **Assets:** /images/v3/*.webp, /tutorials/*.webp and .jpg, a BOQ preview PNG.
- **Auth:** [FACT] Google OAuth plus email and password with a verify step and password rules (8 or more characters, upper, lower, number). Login field says "Email or phone".
- **Payments:** [FACT] Razorpay and Stripe named in copy. No SDK scripts observed.
- **Error monitoring:** [FACT] Sentry (privacy page). **Analytics:** an unnamed usage analytics provider.
- **AI providers named in copy:** [FACT] GPT-4o (room reading, photo analysis), Kling and Kling 3.0 (video). Terms say providers may change.
- **CAD conversion:** [FACT] "APS/ODA conversion" (Autodesk Platform Services and/or Open Design Alliance) and IDS validation (buildingSMART Information Delivery Specification).
- **3D viewer library and video player:** [UNVERIFIED]. The home "Film" is 4:47 with chapters; only poster images were visible.
- **Hosting:** [FACT] privacy page says a SOC 2 Type II cloud, unnamed.
- **Sitemap:** 22 URLs, all with the same lastmod timestamp. [INFER] Generated at build or request time.

## 10. Inconsistencies and unverifiable items

- Company location: "Made in Bengaluru" in the footer versus Berlin, Germany with CET hours on /contact.
- Node count: "24+ AI nodes" on /workflows versus 31 nodes in the Product Hunt launch comment.
- Inactivity policy: 24 months to deletion (privacy) versus deactivation after 120 days (terms).
- Privacy page dates: "effective March 1, 2026" alongside "Last updated November 2026".
- The /demo canvas carries a date stamp of "May 2027", in the future at the time of study.
- Grievance officer fields on the privacy page are unfilled placeholders.
- "Plot to Floor Plan Options" has a template card but no detail page in the sitemap.
- Two job listings tied to "BuildFlow" by search returned 410 Gone; the hiring link to the product is unconfirmed.
- Not verifiable without an account: per-node ports, progress UI, review and iteration screens, free tier allowance, annual prices, render resolution, output quality, the dashboard, share and view routes, the API.
- Tutorials and the film could not be played; only titles, durations and posters were read.
- Testimonials and sample numbers are vendor marketing, not independent data.

## 11. Capability table

| Feature | Demonstrated publicly | Advertised | Testable without account | Evidence URL |
|---|---|---|---|---|
| Text brief to floor plan | Sample images only | Yes | No | https://trybuildflow.in/features/floor-plan |
| Plot size to plan options (1 RK to 4 BHK, G+1) | Card text only | Yes | No | https://trybuildflow.in/templates |
| PDF/CAD/photo plan reading | Sample counts on home | Yes | No | https://trybuildflow.in/ |
| 2D plan editor with room schedule and Vastu | Screenshot | Yes | No | https://trybuildflow.in/ |
| Plan export DXF/PDF/SVG/PNG | Text claim | Yes | No | https://trybuildflow.in/ |
| IFC4 model with hosted openings, rooms, storeys | Sample dollhouse image | Yes | No | https://trybuildflow.in/features/3d-model |
| DWG/DXF/IFC to IDS-validated IFC (80 MB cap) | Text claim | Yes | No | https://trybuildflow.in/templates/revit-via-ifc-dwg-dxf-to-ifc |
| In-browser 3D viewer and walkthrough | Images | Yes (no credits) | No | https://trybuildflow.in/ |
| BOQ to IS 1200 with M/L/E split | Sample lines and subtotal | Yes | No | https://trybuildflow.in/templates/ifc-model-to-boq-cost-estimate |
| Concept renders checked against plan | Images | Yes | No | https://trybuildflow.in/features/3d-render |
| 1080p walkthrough video (10 to 15 s) | Poster image | Yes | No | https://trybuildflow.in/templates/floor-plan-to-render-to-video-walkthrough |
| Photo to renovation video (Kling 3.0) | Card text | Yes | No | https://trybuildflow.in/templates/building-photo-to-renovation-video |
| Elevations with provenance labels | Text claim | Yes (Pro and above) | No | https://trybuildflow.in/features/elevations |
| Shop drawings per wall | Text claim | Yes (500 credits) | No | https://trybuildflow.in/pricing |
| Structura structural package with gates | Text claim | Yes (Pro and above) | No | https://trybuildflow.in/features/structura |
| Node canvas (Add node, Describe it, Save, Run) | Static demo canvas | Yes | Partly (chrome visible on /demo) | https://trybuildflow.in/demo |
| Natural language workflow builder | Text claim | Yes | No | https://www.producthunt.com/p/buildflow-2/buildflow-2 |
| Community workflow sharing | Section with CTA | Yes | No | https://trybuildflow.in/workflows |
| Public result share/view links | robots.txt paths only | Implied | No | https://trybuildflow.in/robots.txt |
| Credit pricing per operation | Table | Yes | Yes (page) | https://trybuildflow.in/pricing |
| Tutorial videos (7) | Posters and durations | Yes | Player not confirmed | https://trybuildflow.in/tutorials |
| GLB export | Not mentioned | No | No | none |
| Contractor or developer workflows | Not mentioned | No | No | none |

## 12. URLs read

Public site:

- https://trybuildflow.in/
- https://trybuildflow.in/workflows
- https://trybuildflow.in/pricing
- https://trybuildflow.in/sitemap.xml
- https://trybuildflow.in/robots.txt
- https://trybuildflow.in/templates
- https://trybuildflow.in/templates/brief-to-video-walkthrough
- https://trybuildflow.in/templates/floor-plan-to-render-to-video-walkthrough
- https://trybuildflow.in/templates/ifc-model-to-boq-cost-estimate
- https://trybuildflow.in/templates/building-photo-to-renovation-video
- https://trybuildflow.in/templates/revit-via-ifc-dwg-dxf-to-ifc
- https://trybuildflow.in/tutorials
- https://trybuildflow.in/demo
- https://trybuildflow.in/features/floor-plan
- https://trybuildflow.in/features/3d-model
- https://trybuildflow.in/features/3d-render
- https://trybuildflow.in/features/elevations
- https://trybuildflow.in/features/structura
- https://trybuildflow.in/blog
- https://trybuildflow.in/book-demo
- https://trybuildflow.in/contact
- https://trybuildflow.in/privacy
- https://trybuildflow.in/terms
- https://trybuildflow.in/refund-policy
- https://trybuildflow.in/login (public page only; no sign-in attempted)
- https://trybuildflow.in/register (public page only; no account created)
- https://trybuildflow.in/manifest.json (404)

Third party:

- https://www.producthunt.com/p/buildflow-2/buildflow-2
- https://www.producthunt.com/products/buildflow-2/reviews
- https://join.com/companies/wilhelm-buerode/jobs/16481446 (410 Gone)
- https://join.com/companies/wilhelm-buerode/16590223-senior-aec-bim-ai-engineer-pune-office (410 Gone)

Not fetched (robots disallow): /dashboard/*, /admin/, /kos-admin/, /onboard, /dev/, /preview/, /thank-you/, /share/, /view/, /api/.
