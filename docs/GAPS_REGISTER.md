# Track G gaps register

Written 26 Nov 2026 after the founder asked to "complete the gaps left in each prompt". Every gap below comes from the "Not done" section of that prompt's record. Each gap has one of four states:

- **BUILD:** can be built now with no founder decision, key or phone build. This pass builds these.
- **FOUNDER:** waits on a recorded founder decision, a key, a vendor or people work.
- **PHONE:** needs a phone build or a phone walk (code can be written; the check cannot).
- **SKIP:** belongs to the skipped video work (G-18 to G-20) or is superseded.

The "Done in" column is filled as each gap closes.

| Prompt | Gap | State | Done in |
|---|---|---|---|
| G-01 | Phone gutter 20 to 16 px | PHONE | |
| G-01 | IBM Plex Sans Devanagari | FOUNDER (font not in repo; Noto used) | |
| G-02, G-03, G-04, G-08, G-10, G-12, G-17 | Founder phone walks | PHONE | |
| G-03 | Phone design share link points at the web page | DONE (reaches phones with the next build) | 0a1022ea |
| G-04 | Showcase scenes, captures, professionals strip | FOUNDER (consented content, staging capture run) | |
| G-04 | Pricing words for a non one-day period | NO CHANGE NEEDED: the page already says "daily limit" only for a one-day period and "5 every 7 days" otherwise, read from the stored setting | |
| G-05 | Forward migration on real data copy | FOUNDER | |
| G-06 | Drag to reorder collection items | DONE | 339a758f |
| G-06 | Spec form in the console | DONE | 339a758f |
| G-06 | Provider import, tag suggestions | FOUNDER | |
| G-07 | "Show more" appends in place | DONE | 339a758f |
| G-07 | Missing display variant check | DONE (migration 0085) | 339a758f |
| G-07 | Guide routes | FOUNDER (no guide content) | |
| G-08 | Pull to refresh on the phone listing | DONE in code (needs a build to check) | e2dba989 |
| G-08 | Universal links | FOUNDER (D-RW-10 domain) | |
| G-09 | Launch content | FOUNDER (people, licences, image key) | |
| G-10 | Signed read for private pictures in the member shell | DONE (web; phone still shows icons) | 339a758f |
| G-10 | "Make cover" action | DONE (web) | 339a758f |
| G-11 | Text to image, prices, eval set, third upscale adapter | FOUNDER (D-EC-03 key, vendor docs, licensed fixtures) | |
| G-12 | Spine link on create (project picker) | DONE (starts on None; links the room photo) | 37ce5134 |
| G-12 | History metadata per version | DONE | 37ce5134 |
| G-12 | References panel, prompts, assets, export to project, phone parity | FOUNDER or PHONE (references need compiler-2; phone needs a build) | |
| G-13 | Layers panel with hide and show | DONE (hide saved for everyone, migration 0086) | 6ed48f96, 773a223a |
| G-13 | Inspector x, y, w, h fields | DONE | 6ed48f96 |
| G-13 | Align buttons, grid and snap, marquee, Alt+drag duplicate, Shift axis | DONE | 6ed48f96 |
| G-13 | Unsaved ops kept on the device across a reload (IndexedDB) | DONE | 6ed48f96 |
| G-14 | Idempotency key on the import route | DONE | 81183bd6 |
| G-14 | Provenance row for imports from outside the project | DONE | 57ed301c |
| G-14 | Product card maker name, "No longer listed", licence "No longer available" | DONE for catalogue products; plain licensed images still open | 4e3e34bc |
| G-14 | Presentation frame preset | DONE | b977614a |
| G-14 | API tests for collection item, product and Studio version sources | PARTLY DONE: a catalogue product import is now tested (provenance and notices); collection item and Studio version still untested | 57ed301c |
| G-14 | Texture fill, Collections search in the panel, drag from panel | BUILD (later pass) | |
| G-15 | Shared viewer dark theme | DONE | 6ed48f96 |
| G-15 | Mentions by email or push | FOUNDER (notification policy) | |
| G-16 | Realtime service deploy | FOUNDER (D-G-06) | |
| G-16 | "Canvas deleted" live notice, comments push | BUILD (needs the service to check) | |
| G-17 | Layer rename and hide on the phone, comment pins, edit events | PARTLY DONE: the phone leaves out layers hidden on the web; rename, hide control, pins and events still open | 80ce31a4 |
| G-18 to G-20 | Video | SKIP | |
| G-21 | Rotate step for rotated drawings | DONE for DXF; PDF and image readings still open | 45765484 |
| G-21 | AI room suggestions | FOUNDER (consent wording, key) | |
| G-21 | Server copy of the drawing | FOUNDER (privacy, with account plans) | |
| G-21 | DWG | FOUNDER (D-AE-07) | |
| G-22 | Ceiling height field in the room inspector | DONE | 45765484 |
| G-22 | Perpendicular wall-to-wall measure and area of a drawn shape | DONE | 45765484 |
| G-22 | Walk path, phone 3D | SKIP and FOUNDER (F-7) | |
| G-23 | Running dimensions in DXF | DONE | 45765484 |
| G-23 | Server-side IFC and XLSX | SKIP (D-G-08 chose the browser) | |
| G-23 | Rate columns | FOUNDER (no rate card) | |
| G-24 | Automatic refund on a takedown | DONE | e25ca2d3 |
| G-24 | Credits analytics events | DONE (migration 0084) | e25ca2d3 |
| G-24 | Reconciliation query | DONE | e25ca2d3 |
| G-24 | Payments, video pricing, phone chip | FOUNDER, SKIP, PHONE | |
| G-25 | Run monitoring filters | DONE | 20f9d96d |
| G-25 | Provider health check button | DONE | fcfa5a0e |
| G-25 | Homepage curation, all-images moderation, usage analytics | BUILD (later pass) | |
| G-26 | Retention purge for job failures | DONE | e25ca2d3 |
| G-26 | Failed-jobs list on the Queues page | DONE | e25ca2d3 |
| G-26 | Fail-closed rate limit audit of AI create routes (TD-10) | DONE | e25ca2d3 |
| G-26 | Foreign-key index audit (TD-03) | DONE as a report; indexes to be built by hand | a032a8d2 |
| G-26 | PITR, Redis state, restore drill | FOUNDER (Railway plan settings) | |
| G-27 | Extra failure-case API tests | PARTLY DONE (one concurrency case) | ea0d122b |
| G-27 | Playwright journey, CI | FOUNDER (CI billing TD-69) | |


## Scenario 2 W0.02 latent defects (29 Nov 2026)

| Id | Item | Status | Evidence |
|---|---|---|---|
| FD-02 | Shared canvas file route served hidden images | CLOSED | W0.02, PR #16 |
| FD-03 | Quote and acceptance records cascaded on a person delete | CLOSED (migration 0090) | W0.02, PR #16 |
| FD-04 | Saved plan versions mutable at database level | CLOSED (migration 0090) | W0.02, PR #16 |
| I16 | Quote accept for a non-current plan version | CLOSED (`QUOTE_STALE`) | W0.02, PR #16 |
| A19 | Envelope race and unpriced text runs through `createRun` | CLOSED; inline text paths open until W0.05 | W0.02, PR #16 |
