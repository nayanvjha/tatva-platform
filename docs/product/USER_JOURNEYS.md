# User journeys for Track G

Written 24 Nov 2026. Planning only: no code changed. Eight journeys, each step mapped to the G prompt that makes it work (`docs/00_MASTER_PLAN.md` section 6). The people are illustrative personas, not real users; their budgets and plot sizes are examples, not data. Personas extend the 002 spec section 4 set (`TATVA-DOCS/36-HOME-DESIGN-ECOSYSTEM/04-PROMPT-002-SPECIFICATION.md`).

Column "Works today?" uses: **Yes** (built and on staging), **Partial** (built, gated or missing a piece), **No** (not built). "Gate" names an open founder decision or missing input.

## J1. First-time homeowner: from the website to a first saved idea

Priya has just moved into a 2BHK flat in Gurugram and has no design knowledge.

| # | Step | Module | Works today? | Prompt | Gate |
|---|---|---|---|---|---|
| 1 | Lands on the homepage from a search result and sees one real room with a daylight and evening toggle | Website | No (homepage is one sentence) | G-04 | D-G-01 default; real image pair with consent |
| 2 | Drags the before/after slider on a real redesign | Website | No | G-04 | A consented real output exists |
| 3 | Taps "Find ideas", opens Rooms, then Living room | Collections | No (no collections) | G-05, G-07 | none |
| 4 | Filters by Japandi and greens, sorts by Most saved | Collections | No | G-07 | none |
| 5 | Opens a design, reads the spec block with **Estimated** room size | Collections | No | G-07 | none |
| 6 | Taps Save, is asked to sign in, enters phone and code | Website, Application | Partial (web sign-in behind `WEB_MEMBER_SIGNIN`; SMS off on staging) | G-03 | MVP-D-018 (SMS and DLT) for real members |
| 7 | Completes consent, name and role on the web | Application | No (phone only) | G-04 | Counsel text for the consent notice |
| 8 | Returns to the design; it is saved in a new project "Our living room" | Application, spine | No | G-10 | D-G-04 default |
| 9 | Opens the app on her phone; the project and saved design are there | Phone | No | G-08, G-10 | Store build for the phone |

Done when: steps 1 to 9 run on staging with real content and the phone shows the same project.

## J2. Room redesign: photo to a kept version, a board and a video

Rahul knows what he wants for his bedroom and has a set budget.

| # | Step | Module | Works today? | Prompt | Gate |
|---|---|---|---|---|---|
| 1 | From Home, "Redesign a room I have", photographs the bedroom | Studio | Yes (ARD 04A and 04B intake) | exists | none |
| 2 | Studio reads the room; sizes show **No size yet**; he types two wall lengths | Studio | Partial (reading needs the Claude key; label rules partly in copy) | G-12 | Claude key expires 20 Dec 2026 |
| 3 | Adds a saved collection design as a style reference | Studio | No (`ai_workspace_references` not built) | G-12 | Licence allows AI features |
| 4 | Sees the credit cost and generates three concepts | Studio, Image engine, Credits | Partial (generation built; no image key; no credits) | G-11, G-24 | D-EC-03 image key; D-G-10 |
| 5 | Masks the wardrobe and asks for fluted glass shutters | Studio, Image engine | No (`room_edit` not dispatched) | G-11, G-12 | D-EC-03 |
| 6 | Makes two variations of the result | Studio | Partial | G-11 | D-EC-03 |
| 7 | Restores the original to compare; the original was never changed | Studio | Yes (versions and restore exist) | exists | none |
| 8 | Keeps version 3 and sends it to Canvas | Studio, Canvas | No | G-13 | D-G-05 default |
| 9 | Adds furniture cards; one shows **Exact product**, one **Similar product** | Canvas | No | G-14 | Products listed with supplier permission (D-EC-05) |
| 10 | Animates the kept image with a slow push-in, labelled "Animated from your image" | Video | No | G-19 | none (no AI) |
| 11 | Exports the board as PDF and the clip as MP4, shares a link with a carpenter | Canvas, Video, spine | No | G-15, G-18 | none |

Done when: an automated test and a scripted staging run pass steps 1 to 11 with the fake adapter in test and real keys on staging (master plan phase H).

## J3. Plan a house: plot to plan to 3D to exports

Meena has a residential plot in Gurugram and wants a 3BHK with a pooja room and Vastu preferences.

| # | Step | Module | Works today? | Prompt | Gate |
|---|---|---|---|---|---|
| 1 | Opens "Plan a new house" on the web; enters plot size and facing | Plans | Yes (Plan Studio, `SiteSetup.tsx`) | exists | `PLAN_STUDIO` off in production |
| 2 | Describes needs in words; Plan Studio generates options (rule-based, labelled "Rule-based, not AI" or AI when signed in) | Plans | Yes | exists | none |
| 3 | Compares options, picks one, edits walls and rooms | Plans | Yes | exists | none |
| 4 | Sets north; Vastu panel shows one of the five result words and the fixed line | Plans | Yes | exists | SD-13 sources |
| 5 | Views 3D with evening light | Plans | Yes (`View3D.tsx`, light moods) | exists | none |
| 6 | Saves to her account; the plan becomes a project asset | Plans, spine | Partial (account save exists; no spine) | G-10 | none |
| 7 | Sees BOQ quantities; costs show "No rate yet" | Plans | Partial (quantities only) | exists | D-DS-071 rate source |
| 8 | Picks the living room and opens it in Studio as "Picture this room" | Plans, Studio | Partial (`plan_render`, room links exist) | G-12 | D-EC-03 |
| 9 | Renders a 3D camera-path walkthrough video of the plan | Video | No | G-20 | G-22 done; browser capture first |
| 10 | Exports PDF sheets and DXF; shares with an architect | Plans | Yes (sheets J-39, DXF) | exists | none |

Done when: steps 6, 8 and 9 work and the plan, room pictures and walkthrough sit in one project.

## J4. Interior designer: client board and presentation

Ananya runs a two-person studio and prepares a living and dining scheme for a client.

| # | Step | Module | Works today? | Prompt | Gate |
|---|---|---|---|---|---|
| 1 | Switches to her professional role on the web; opens "Start a client design" | Application | No (web shell missing) | G-03 | none |
| 2 | Creates a project, invites the client by phone as a commenter | Spine | Partial (0065 people and roles exist for plans and home projects) | G-10 | SMS for invites to real numbers |
| 3 | Imports her own portfolio photos and two Collections designs | Canvas | No | G-13, G-14 | Licence allows display |
| 4 | Builds a palette from a photo and adds material swatches | Canvas | No | G-14 | none |
| 5 | Adds lighting and furniture product cards with size lines and data states | Canvas | No | G-14 | Supplier permission for real products |
| 6 | Lays out three frames with the "Client presentation" preset | Canvas | No | G-14 | none |
| 7 | Client opens the share link, leaves pinned comments; Ananya resolves them | Canvas | No | G-15 | none |
| 8 | Both edit at the same time with cursors | Canvas | No | G-16 | D-G-06 (new service and cost) |
| 9 | Exports a PDF deck, one frame per page | Canvas | No | G-15 | none |

Done when: steps 1 to 7 and 9 work; step 8 only after D-G-06.

## J5. Architect: plan drawing to IFC

Vikram does independent houses and receives a client's PDF plan.

| # | Step | Module | Works today? | Prompt | Gate |
|---|---|---|---|---|---|
| 1 | Uploads a PDF of a floor plan | Plans | Partial (underlay upload exists, stays in the browser) | G-21 | none |
| 2 | Tatva reads walls, doors, windows and rooms with a confidence per element | Plans | No | G-21 | Claude key for the AI read |
| 3 | Low-confidence elements are highlighted; he corrects them in a review step | Plans | No | G-21 | none |
| 4 | Sizes from a scaled drawing are **Calibrated**; others **Estimated** | Plans | Partial (labels exist in Plan Studio) | G-21 | none |
| 5 | Imports a DXF of the same site for comparison | Plans | No (DXF export only) | G-21 | none |
| 6 | Edits, adds a second floor, checks 3D | Plans | Yes | G-22 for gaps | none |
| 7 | Exports IFC4, SVG, PDF sheets, DXF and a BOQ spreadsheet | Plans | Partial (SVG, DXF, PDF exist; IFC and spreadsheet not) | G-23 | D-G-08 IFC route |
| 8 | Sends the plan into a conversation with the homeowner | Plans | Yes (`/plans/:id/send`) | exists | `features.plan_studio` |

Done when: a PDF plan becomes an editable plan with confidence and a correction step, and IFC4 exports open in a standard IFC viewer (G-23 names the check).

## J6. Supplier: products that appear honestly in designs

Woodline makes sofas and beds and has given Tatva written permission.

| # | Step | Module | Works today? | Prompt | Gate |
|---|---|---|---|---|---|
| 1 | Staff onboard the supplier organisation and record written permission | Admin | Yes (supplier and source permissions in the console) | exists | D-EC-05 permission on file |
| 2 | Supplier member signs in at `/supplier` and uploads a product sheet | Supplier area | Yes (EC-017) | exists | `WEB_MEMBER_SIGNIN` |
| 3 | Staff review the import; unverified records are never published | Admin | Yes | exists | none |
| 4 | A product appears in Canvas furniture tools and Studio product picks | Canvas, Studio | No (Canvas), Yes (Studio product-aware redesign) | G-14 | none |
| 5 | Designs that used the product as an input show **Exact product**; lookalikes show **Similar product** | Studio, Canvas | Partial | G-12, G-14 | none |
| 6 | Homeowners use "Ask the supplier"; no price or cart | Products | Yes | exists | D-EC-0601, D-EC-12 |
| 7 | Supplier sees enquiries and replies | Supplier area | Yes | exists | none |

Done when: a product added by a supplier reaches a Canvas board with the right match label, and nothing shows a price while D-EC-0601 holds.

## J7. Staff curator: building a collection

A Tatva staff member builds the "Pooja corners for small flats" collection.

| # | Step | Module | Works today? | Prompt | Gate |
|---|---|---|---|---|---|
| 1 | Signs in to the console with password and TOTP | Admin | Yes | exists | none |
| 2 | Registers a content source and licence; runs the licence dry run | Admin | Partial (library sources and licences exist; dry run script exists) | G-06 | Provider API key for the dry run |
| 3 | Imports licensed images; J-12 processes and holds them for review | Admin | Partial (J-36 with `FixtureProvider` only) | G-06 | D-G-03 content sources |
| 4 | Tags items to the Pooja room node; accepts or rejects AI tag suggestions; fills spec fields | Admin | Partial (tags and suggestions exist; nodes and specs do not) | G-05, G-06 | none |
| 5 | Commissions AI originals; each reviewed and labelled "Made with AI" | Admin, Image engine | No | G-09 | D-EC-03 image key; AI rule 7 decision row |
| 6 | Creates the collection, orders and pins items, schedules it | Admin | No | G-06 | none |
| 7 | Features it on the homepage for two weeks | Admin | No | G-25 | none |
| 8 | Handles a takedown request within its clock | Admin | Yes (removal requests with SLA) | exists | none |

Done when: a collection goes from source registration to a live, indexed page with every image's licence recorded, and the takedown path removes an item end to end.

## J8. Video maker: from images to a shareable clip

A homeowner (or a professional preparing a social post) wants a short clip of a finished design.

| # | Step | Module | Works today? | Prompt | Gate |
|---|---|---|---|---|---|
| 1 | Selects an image asset in a project and chooses Animate | Video | No | G-18 | none |
| 2 | Picks a conventional motion (pan, zoom, before/after wipe, day to night) | Video | No | G-19 | none (no AI) |
| 3 | Or picks AI image-to-video; sees the cost and that the image is sent to an outside service | Video, Credits | No | G-18, G-24 | D-G-07 provider, key and spend cap |
| 4 | Submits; sees real stages; leaves the screen; gets a notification | Video, Application | No | G-18 | none |
| 5 | Previews the MP4 with its label ("Animated from your image", "Made with AI" or "3D render") | Video | No | G-18, G-19, G-20 | none |
| 6 | Downloads or adds it to a Canvas frame | Video, Canvas | No | G-18, G-15 | none |
| 7 | Renders a plan walkthrough along a camera path for the same project | Video, Plans | No | G-20 | G-22; F-8 for a Blender renderer |

Done when: a user selects an image, chooses motion, submits, tracks, previews and downloads a real MP4, with AI video, conventional animation and 3D render labelled separately (master plan phase E).

## Coverage check

| Prompt | Journeys that need it |
|---|---|
| G-03 | J1, J4 |
| G-04 | J1 |
| G-05, G-06, G-07 | J1, J7 |
| G-08 | J1 |
| G-09 | J7 |
| G-10 | J1, J2, J3, J4 |
| G-11 | J2, J7 |
| G-12 | J2, J3, J6 |
| G-13, G-14, G-15 | J2, J4, J6, J8 |
| G-16 | J4 |
| G-18, G-19, G-20 | J2, J3, J8 |
| G-21, G-22, G-23 | J3, J5 |
| G-24 | J2, J8 |
| G-25 | J7 |
| G-17, G-26, G-27, G-28 | All (phone canvas, hardening, journey tests, release) |
