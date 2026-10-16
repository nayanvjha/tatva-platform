# Phase 4 (P4 Taxonomy and profiles): implementation record

Specification: `TATVA_DEVELOPMENT_SPECIFICATION_v1.1.md` §2 row P4, §7 M3, §8 A5 and A6; `08-TATVA-MVP-API.md` §2.4 and §2.6; `07-TATVA-MVP-DATABASE.md` §3.4, §3.5, §8.3, §8.4. Status key as in the P1 record.

P4 objective: professional onboarding and profile; categories as data. Definition of done: PROFILE and CATEGORY MUSTs pass (minus homeowner onboarding, which is cut).

## Slice 1 (3 October 2026): data, taxonomy API, professional self-service API

| Item | Status | Where |
|---|---|---|
| Migration 0005 (batch M3): `localities`, `categories`, `services`, `homeowner_profiles`, `professionals`, `professional_categories`, `professional_services`, `professional_localities` | IMPLEMENTED | `packages/db/migrations/0005_taxonomy_profiles.sql` (D-P4-01) |
| Seeds: 16 categories (15 active and published, Furniture inactive), 26 Gurugram localities with zones | IMPLEMENTED | `packages/db/seeds/003_taxonomy.sql` |
| Services per category | NOT SEEDED: `[MISSING]` in 07 (G-08) | Ops add them on ADM-14 (D-P4-02) |
| `GET /taxonomy/categories` (ETag, 304, 60 s), `GET /taxonomy/categories/{id}/services`, `GET /locations` | IMPLEMENTED | `apps/api/src/modules/taxonomy` |
| Categories live within 60 s (CATEGORY-001) | IMPLEMENTED | every read goes to the database; HTTP cache adds at most 60 s |
| `GET`, `POST`, `PATCH /professionals/me`; `POST /professionals/me/categories`; `PUT /professionals/me/localities`, `/services` | IMPLEMENTED | `apps/api/src/modules/professionals` |
| Slug from the display name, unique with a short suffix, never `me` or `former-*`; stable on rename | IMPLEMENTED | REQ-DISC-011 |
| COA rule for categories requiring registration | IMPLEMENTED | 422 `COA_REQUIRED` on create, category change and removal |
| Completeness as named items, recomputed on every write | IMPLEMENTED | `portfolio_images` and `verification_documents` stay listed until P6 and P7 |
| Re-review of sensitive changes for verified professionals | PLANNED (P7) | D-P4-03 |
| `cover_file_id` | PLANNED (P5) | column exists, no foreign key yet (D-P4-01) |
| Unverified never public (PROFILE-015) | IMPLEMENTED | `public` false with `public_reason` |
| `GET /me` `professional` block, `professional_step`, `professional_done` | IMPLEMENTED | `me.service.ts` |
| J-10 erasure: professional tombstone ("Former member", slug `former-<id>`), links and homeowner profile deleted | IMPLEMENTED | `apps/worker/src/jobs/deletion.ts` |
| Tests | 9 API end-to-end (`professionals.e2e.test.ts`), seed counts, J-10 extended | |

## Slice 2 (3 October 2026): professional onboarding and profile editor in the app

| Item | Status | Where |
|---|---|---|
| P-01 intro (requirements list, Start or Continue, Not now) | IMPLEMENTED | `apps/mobile/src/app/onboarding/pro/index.tsx` |
| P-02 category and experience (main category, up to 3 more, years, team, business name, GSTIN; COA number only for a `coa` category; first save creates the profile) | IMPLEMENTED | `onboarding/pro/category.tsx` |
| P-03 service area (search, All of Gurugram, at least one) | IMPLEMENTED | `onboarding/pro/area.tsx` |
| P-04 services per chosen category; a category with no services says so and does not block | IMPLEMENTED | `onboarding/pro/services.tsx` (D-P4-02) |
| P-05 first portfolio project, P-06 verification documents | PLANNED (P6, P7) | onboarding resumes at the preview meanwhile (D-P4-05) |
| P-07 preview (private banner, sections with Edit or Add, named items still to do) | IMPLEMENTED | `onboarding/pro/preview.tsx` |
| P-12 edit profile (fields, save when changed, links to categories, area, services) | IMPLEMENTED | `apps/mobile/src/app/pro/profile.tsx` |
| Resume at the saved step; role choice leads a professional to P-01; professional home and Account link to set-up or editing | IMPLEMENTED | `lib/professional.ts`, `onboarding/role.tsx`, `(tabs)/home.tsx`, `(tabs)/account.tsx` |
| Tests | 4 screen tests (`src/lib/pro-onboarding.test.tsx`): COA field only for Architect and the create call, All of Gurugram, empty services continue, preview items | |
| Visual check on the iOS simulator (EAS development build, local API) | PARTIAL | P-01 and P-02 render with the live categories; simulator input stopped responding mid-run, so P-03 to P-12 are covered by the screen tests only. Full walk-through on the founder's phone pending |

## Slice 3 (3 October 2026): admin taxonomy API

| Item | Status | Where |
|---|---|---|
| `GET`, `POST /admin/taxonomy/categories`; `PATCH /admin/taxonomy/categories/{id}`; `POST /admin/taxonomy/categories/{id}/publish` | IMPLEMENTED | `apps/api/src/modules/admin-taxonomy` |
| Ops edit only a draft's descriptive fields; targets, publish, deactivate and reactivate are super admin; support reads without targets | IMPLEMENTED | D-P4-06 |
| Deactivation in use needs an active `replacement_id` (409 `IN_USE` with `primary_count`); the answer carries `affected` counts | IMPLEMENTED | moving professionals to the replacement is not automatic: they keep the old category until they edit (ops follow-up, P8 queue) |
| `GET`, `POST`, `PATCH /admin/taxonomy/services` (support 403; ops create inactive; edit is super admin) | IMPLEMENTED | |
| `GET`, `POST`, `PATCH /admin/locations` (Gurugram only; slug fixed; write is super admin) | IMPLEMENTED | |
| Reason header with levels R, C1, C2 and audit rows carrying the reason | IMPLEMENTED | `apps/api/src/common/http/action-reason.ts` |
| Tests | 9 API end-to-end (`admin-taxonomy.e2e.test.ts`): roles, reason errors, publish, IN_USE, services, areas, audit | |

## Slice 4 (3 October 2026): admin console ADM-14 and ADM-15

| Item | Status | Where |
|---|---|---|
| ADM-14 list: name, status pill, registration, services, verified professionals, target (hidden for support), version, published on; status filter in the URL | IMPLEMENTED | `apps/web/src/app/console/(app)/categories/page.tsx` |
| Add category (draft; slug from the name, editable until saved) with a reason | IMPLEMENTED | `categories/AddCategory.tsx` |
| Editor: fields, Save draft or Save, Publish (C1 with impact statement), Deactivate (C2; on 409 `IN_USE` asks for the suggested replacement), Reactivate (C1); ops edit drafts only, super admin actions shown disabled with "Requires Super admin role" | IMPLEMENTED | `categories/[id]/CategoryEditor.tsx` |
| Services: list, Add service (ops: switched off), Switch on or off (super admin, C1 to switch off) | IMPLEMENTED | `categories/[id]/ServicesPanel.tsx` |
| ADM-15 areas: name, slug, zone, pincode, professionals serving, status; Add locality, Edit, Turn off or on with reasons; 6-digit pincode check; read only for ops | IMPLEMENTED | `apps/web/src/app/console/(app)/areas` |
| Drag to reorder categories | PARTIAL | sort order is a field in the editor |
| "Proposed by {staff}" pill on ops drafts | DEFERRED | needs a `created_by_staff_id` column; the audit log already records who created it |
| NTF-60 to professionals whose primary category is deactivated; P-10 asking for a new primary | PLANNED | with the notification catalogue growth and P-10 (MVP-D-061); the replacement is stored on the category now |
| Offline and maintenance banners on these pages | PLANNED (P14) | as the rest of the console |
| Tests | 3 Playwright tests x 2 viewports (`e2e/taxonomy.spec.ts`) against the stub API; writes and role rules are in the API tests | |
| Visual check (local API, super admin and ops sessions) | IMPLEMENTED | add, add service, publish, deactivate with the C2 rule, area edit with pincode check, ops read-only state; audit rows carry each reason |

## Slice 5 (3 October 2026): H-04 homeowner locality, asked in context

| Item | Status | Where |
|---|---|---|
| `GET /me/homeowner-profile` (role held; missing row reads as nulls; `budget_bands_available`) and `PATCH /me/homeowner-profile` (active homeowner; active Gurugram locality; interests checked against active categories, 422 `CATEGORY_INACTIVE`; band refused while none exist; `mark_onboarded` keeps the first time) | IMPLEMENTED | `apps/api/src/modules/homeowner` |
| H-04 screen: search, Gurugram areas, "My area isn't listed" with the Gurugram-only message, Continue, Skip; edit mode from Account starts on the saved area | IMPLEMENTED | `apps/mobile/src/app/onboarding/homeowner/place.tsx` (D-P4-07) |
| Asked in context on the homeowner home until answered or skipped; "Your area" row in Account | IMPLEMENTED | `(tabs)/home.tsx`, `(tabs)/account.tsx` |
| Budget band chips | BLOCKED | band values `[MISSING]` (MVP-D-043, founder decision); the API already refuses any band until they exist |
| Analytics `ho_onboarding_step_completed` | PLANNED (P13) | client analytics pipeline |
| Tests | 5 API end-to-end (in `professionals.e2e.test.ts`), 4 screen tests (`src/lib/homeowner-place.test.tsx`) | |
| Visual check on the simulator | NOT DONE | the local signed-in test account is a professional; covered by the screen tests |

## Design alignment, professional screens (16 Oct 2026)

The P-01 to P-04, P-07 and P-12 screens were rebuilt to the final design sheets (`tatva-pro-onboarding`, `tatva-pro-profile`, `tatva-media-upload`, 6 Oct 2026), per `TATVA-DOCS/17-BUILD-ROADMAP/phases/DESIGN-ALIGNMENT-P3-P5.md`. Sheets are the truth; copy is the sheet's exact copy, PROPOSED strings included. Decisions D-DA-P-01 to D-DA-P-20.

| Screen | Now matches | Where |
|---|---|---|
| Frame (P-02 to P-07) | Back, "Step n of 7: name" with the seven-segment bar in the app bar, one title-1 question, sticky bar with a top hairline and one 48 primary; a disabled button's reason above it as real text; edit mode (`?from=`) with a plain title, "Save" and the toast "Saved" on return | `components/pro/ProScreen.tsx` (D-DA-P-01, D-DA-P-02) |
| P-01 | Centred wordmark, 4:3 photograph (sunken ground when it fails), headline, requirement rows from the requirements setting (`GET /professionals/requirements`), "We usually review within 24 hours." with the clock icon, the saved line, the honesty caption; loading skeleton with "Loading your account", Starting, requirements list failed note, offline reason, request failed toast, returning "Continue your profile" with "You stopped at: ...", role added toast (`?added=1`), active role homeowner card | `onboarding/pro/index.tsx` (D-DA-P-03 to D-DA-P-05) |
| P-02 | Two-column 64 tiles with icons, 2 pt border, fill and tick; "Choose a main category to continue"; other categories behind "Add other categories" as checkbox tiles without the main one, removable chips, "n of 3 added", limit warning with icon; Architect field after the categories with the Act helper, "Why we ask" sheet and Continue off until filled; steppers for years (0 to 70) and team size ("Include yourself."); "Business or studio name (optional)"; GSTIN upper case, checked on blur, "Never shown on your profile."; tile skeletons; empty and load error with the retry only; save failed and too many changes banners; category no longer offered clears the choice; offline; edit mode; one column at large text; local draft on session expiry | `onboarding/pro/category.tsx` (D-DA-P-06, D-DA-P-07) |
| P-03 | Small lede; bordered "All of Gurugram" checkbox row; chips with "+n more", "Clear all" and a live count ("All 26 selected", "n of total selected" in edit); search pinned under the app bar; rows 56 with a trailing checkbox, no zone line; empty search with "Clear search"; exact reason; skeleton, load error, save failed, offline, edit mode | `onboarding/pro/area.tsx` (D-DA-P-11) |
| P-04 | Neutral launch-state banner; "Choose what you take on yourself."; title-3 group headings with "n chosen"; toggle chips with tick, soft fill and bronze border; full reason; heading skeletons with pill bones; categories changed info banner keeping valid choices; save failed, offline, edit mode | `onboarding/pro/services.tsx` |
| P-07 | The public profile layout under a pinned frame: "Preview" with "Step 7 of 7: Preview" while onboarding, status pill after; frame "Only you can see this" (not started, in review) or deletion pending with its date; "Still to add" rows routed to the fix; cover placeholder, 56 avatar over the cover edge, name, business, tags (Architect only after the COA check), area, facts; Work with "Open portfolio", About, Services, each with Edit; inert "Message {first name}" with its caption; skeleton, load failed, offline cached; role dialog; Done completes onboarding | `onboarding/pro/preview.tsx` (D-DA-P-12 to D-DA-P-14, D-DA-P-17) |
| P-12 | App bar "Edit profile" with Preview; first-visit line; "Finish your profile"; sections Identity, About, Trade, Registration, Service area, Services; placeholders; bio counter that goes over 400 in danger instead of cutting; validation on Save with the first error focused; GSTIN on blur; registration required; "These numbers are never shown on your profile."; "Areas you serve" with "and n more"; "Services you offer" (no Change when none are listed); read-only while saving; save failed, too many saves, offline; leave-with-changes dialog on back, Preview and Change; no active main category; role state; skeleton | `app/pro/profile.tsx` (D-DA-P-15, D-DA-P-16, D-DA-P-19) |
| Tests | 33 screen tests (`src/lib/pro-onboarding.test.tsx`, P-01 to P-04) and 19 (`src/lib/pro-profile.test.tsx`, P-07 and P-12); 1 API end-to-end for the requirements route | |

Later phases, not built here: P-05 and P-06 moments (P6, P7); P-07 frames after submission (needs more, not approved, verified, change under review, badge to H-33, share sheet, link copied or failed, suspended) and the "Submit documents" action (P7); P-12 sensitive change dialog, sent for review, under review and verification suspended (P7); P-10 frames; P-11. Owned by other groups: A-02 to A-06 deltas and the A-03 "Sign in again to continue" banner (sign-in), "Role add failed" toast on A-07 (account).

## Design alignment, admin console (16 Oct 2026)

ADM-14, ADM-15 and the Image review page rebuilt to `tatva-admin-shell.html` 31.7, 31.8, 38.1, 38.2 and 38.4 (Image review, not a designed screen, follows the ADM-21 queue pattern in `tatva-admin-moderation.html`), with the QA-05 fix from `tatva-design-qa.html` (region "Try again" is secondary).

| Item | Status | Where |
|---|---|---|
| Kit: DataTable keeps the toolbar and real headers in every state (loading five rows, cleared tick, filtered empty, region error), Previous and Next always shown, changed row held for the toast; ReasonDialog as K.reason; Switch; Stepper; role line under a disabled control; page-state block | IMPLEMENTED | `apps/web/src/components/ui`, `components/admin` |
| ADM-14 list: All, Active, Draft, Inactive with counts; search; "16 categories"; pages of 50; Registration "Council of Architecture" or "None"; Target (not for Support); Version and Published on leave below 1280; fixed Name column below 1024 | IMPLEMENTED | `(app)/categories/page.tsx`, `columns.tsx`, `lib/taxonomy-model.ts` (D-DA-W-01) |
| ADM-14 list states: loading (`loading.tsx`), empty before seeding ("No categories yet.", "Create the first one.", "Add category"), filtered empty, load failed with tabs and toolbar kept, offline (Add category disabled), saved (toast and the changed row) | IMPLEMENTED | same |
| ADM-14 editor: 8 and 4 columns, stacked below 1280; pill and "Version 3 · published Sat 3 Oct 2026"; Name, Slug, Description, Sort order Stepper, "Registration required" Select with its info banner, Internal target; services as rows with pill and switch | IMPLEMENTED | `(app)/categories/[id]` |
| ADM-14 roles: Super admin actions by status (Publish category and Save draft; Save changes and, apart, Deactivate category; Reactivate category); Operations with the role line on what it cannot do and the live read-only line; Support reads the fields and services with one line instead of the actions | IMPLEMENTED | `CategoryEditor.tsx`, `ServicesPanel.tsx` (D-DA-W-05) |
| ADM-14 dialogs and results: Save draft, Publish, Save changes, Add service, Turn off service, Reactivate, Deactivate with the replacement Select on 409 `IN_USE`, missing reason, participles, save failed; toasts "Draft saved", "Published. Version 1 is live.", "Saved. Version 4 is live.", "Category deactivated", "Category reactivated", "Service added", "Service turned off" | IMPLEMENTED | same (D-DA-W-06) |
| ADM-14 conflict on save: warning naming who and when, "Reload", the action row removed, the typed reason kept to copy; not available ("This category isn't available.", "Back to Categories"); loading | IMPLEMENTED | `CategoryEditor.tsx`, `EditorHeader.tsx`, `[id]/loading.tsx` (D-DA-W-03) |
| Add category as the unsaved draft editor at `/categories/new` | IMPLEMENTED | `(app)/categories/new` (D-DA-W-02) |
| ADM-15: All, Active, Off with counts; search by name or pincode; "City: Gurugram · 26 localities"; A to Z with numbers in order; "Not set"; Slug leaves below 1280; row actions "Edit" and "Turn off" or "Turn on" named with the locality, one "Edit" below 1024 whose dialog holds the switch; Operations without Actions, Add locality disabled with the role line; Support by URL forbidden with no data read | IMPLEMENTED | `(app)/areas` |
| ADM-15 dialogs: Add locality, Edit (read-only Slug), field errors, Saving, save failed, Turn off and Turn on (C1) with the affected count; toasts and the changed row | IMPLEMENTED | `areas/AreaDialogs.tsx` (D-DA-W-10) |
| Image review restyled: Image, Uploaded by, Reason, "Past 24 h" pill, Waiting in hours, Review; the four table states; toasts | IMPLEMENTED | `(app)/images` (D-DA-W-12) |
| API: `if_updated_at` on category PATCH and publish with the 409 naming who saved first; Support reads services | IMPLEMENTED | `apps/api/src/modules/admin-taxonomy` |
| Keyboard shortcuts, shortcuts sheet, "Back online" banner, stale list banners | NOT BUILT | PROPOSED in the sheet or owed by later screens |
| Tests | 29 screen tests (`apps/web/src/app/console/console-screens.test.tsx`), list and date rules in `console-rules.test.ts`, 9 Playwright flows x 2 viewports (`e2e/taxonomy.spec.ts`), 1 API end-to-end (conflict on save) and the Support read in `admin-taxonomy.e2e.test.ts` | |

## Remaining in P4

Nothing buildable. Blocked on the founder: services per category (D-P4-02, ops can now add them on ADM-14) and budget band values (MVP-D-043).
