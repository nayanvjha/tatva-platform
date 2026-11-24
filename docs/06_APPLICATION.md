# 06 Application: the signed-in shell on web and phone

Written 24 Nov 2026 for Track G. Planning only: no code changed. The shell is built in steps: G-03 (navigation, share links, errors), G-10 (Projects and Library on the project spine), G-12 (Studio entry), G-17 (Canvas on the phone). Words for states come from the 002 spec section 7.

## 1. What exists today

### 1.1 Phone (`apps/mobile`)

| Part | State | Evidence |
|---|---|---|
| Tabs | Six tab routes hidden by role: `home`, `index` (Discover), `canvas` (labelled Ideas), `messages`, `portfolio`, `account`. Homeowner sees Home, Discover, Ideas, Messages, Account; professional sees Home, Discover, Ideas, Messages, Portfolio; guest sees Discover, Ideas, Sign in | `src/app/(tabs)/_layout.tsx` |
| Tab bar | Floating white pill, 64 high, sliding capsule, reduced-motion aware | `src/components/TabBar.tsx`, `docs/floating-tab-bar.md` |
| Home | Homeowner: `HomeownerHome.tsx` reads `/home` and `/home/continue`; professional: `ProfessionalHome.tsx` | `src/components/home/` |
| Notifications | Notification centre screen, bell and badge | `src/app/notifications.tsx`, `src/lib/notifications.ts` |
| Account | Hub with role switch, logout-all, privacy, notifications, blocked, delete, help | `src/app/(tabs)/account.tsx` (691 lines) |
| Gates | `FeatureGate` and `NotAvailableScreen`; `NotSetUp` banner | `src/components/NotAvailable.tsx`, `src/components/NotSetUp.tsx` |
| Offline | Banner, write gating, 24-hour read cache; nothing queued (MVP-D-053) | `src/lib/connection.ts`, `src/lib/offline-cache.ts` |

### 1.2 Web (`apps/web`, public host, signed in)

No member shell exists. Signed-in areas are separate islands: Plan Studio (`/studio/plan`, own account page), AI helpers (`/studio/ai`), AI workspace, Wall Studio, products enquiries, supplier area. The only account page is `/studio/plan/account` (sessions and sign-out). No saved items, no notifications page, no profile edit (web audit section 2 "Account").

## 2. Shell principles

1. **One shell, two renderers.** The same five destinations (Home, Projects, Library, Notifications, Account) and the same module entry points on web and phone; layouts differ by screen size, not by product.
2. **The project spine is the spine of the shell.** Projects lists `home_projects` the member owns or belongs to (0065 people and roles); Library lists the member's `project_assets` across projects plus unfiled saves (G-10).
3. **Entry points exist only for live features** (002 spec 7.6). A module behind an off switch has no tile, no rail item, no tab.
4. **Every list has four states**: loading skeleton, empty with one action, error with retry, and content. Lists that depend on a key or a data source add "Not set up yet".
5. **Guests can look, not keep.** Saving prompts sign-in at that moment and returns to the same place (`?next`, already supported by `/sign-in`).

## 3. Web shell (G-03, G-10)

### 3.1 Layout

```
>= 1024 px
+----------+---------------------------------------------------------+
| Tatva    |  Search ................................   (bell) (me)  |
|          +---------------------------------------------------------+
| Home     |                                                         |
| Projects |                 page content                            |
| Library  |                                                         |
| Notifs   |                                                         |
| Account  |                                                         |
|----------|                                                         |
| Collect. |                                                         |
| Studio   |                                                         |
| Canvas   |                                                         |
| Plans    |                                                         |
| Video    |                                                         |
| [Start]  |                                                         |
+----------+---------------------------------------------------------+

768 to 1023 px: rail collapses to icons with visible labels on focus and hover.
< 768 px: no rail; bottom bar Home, Projects, (+ Start), Library, Account;
          notifications behind the header bell; modules from Home tiles and "+ Start".
```

Full-screen tools (Studio workspace, Canvas, Plan Studio editor) hide the rail and show a slim top bar with a back control to the project, the project name and the tool's own controls. This keeps the existing `WorkspaceShell.tsx` and Plan Studio layouts intact.

### 3.2 Routes (proposed; final names in G-03)

| Path | Screen |
|---|---|
| `/home` | Member home (the public `/` stays the website) |
| `/projects`, `/projects/[id]` | Projects list and project overview |
| `/library` | Library (all assets, filters by kind) |
| `/notifications` | In-app notifications (`GET /notifications`, exists) |
| `/account`, `/account/*` | Profile, sessions (moves from `/studio/plan/account`), notification preferences, privacy and consent, deletion |

Existing tool paths keep their URLs: `/studio/ai/workspace/[projectId]`, `/studio/plan`, `/studio/wall/*`, `/products/*`, `/supplier/*`. `src/lib/robots.ts` already lists `/home`, `/account`, `/notifications` and similar as disallowed; they become real routes and stay never indexed.

## 4. Phone shell (G-03, G-10, G-17)

The five-tab cap and the D-EC-11 names stay. Projects and Library are reached from Home and from Ideas, not from new tabs, because a sixth tab and a hamburger menu are banned by the mobile foundations sheet.

| Tab | Homeowner | Professional | Guest |
|---|---|---|---|
| 1 | Home: ask, six choices, **Your projects** rail, **Recently saved** rail, Continue | Home: "What would you like to work on today?", client projects | Home: six choices, sign-in prompt on save |
| 2 | Discover (professionals) | Discover | Discover |
| 3 | Ideas: segments Collections, Products, Boards, **Saved** (Library) | Same | Collections, Products |
| 4 | Messages | Messages | Sign in |
| 5 | Account (with **Projects** and **Library** rows at the top) | Portfolio (Account from the header avatar, as today) | none |

Notifications stay behind the header bell on every tab (existing). Projects open as pushed screens (`/projects/[id]`, proposed); the existing `plans/project/[id].tsx` (home project people and checklist) becomes the project overview's "People" section rather than a separate screen.

If the founder prefers a Projects tab, the trade is to drop Discover to a Home tile; that is a change to D-EC-11 and must be recorded as a decision first.

## 5. Destinations

### 5.1 Home

| Block | Content | Source |
|---|---|---|
| Ask | "What would you like to design today?" and the six choices (002 spec 3.1) | Feature registry |
| Continue | Latest designs, plans, boards, projects, newest first | `GET /home/continue` (exists) extended with project assets |
| Your projects | Up to 6 project cards (cover asset, name, last change, people count) | `GET /projects` (proposed, G-10) |
| Recently saved | Up to 12 assets | `GET /library?limit=12` (proposed) |
| Jobs in progress | Running AI runs, exports, videos with real stage text | `ai_runs.progress`, export `stage` columns |

### 5.2 Projects

List: cards with cover, name, role ("Owner", "Editor", "Viewer"), last activity. Sort: last activity (default), name. Filter: owned by me, shared with me, archived. Project overview tabs: **Assets** (grid by kind), **Plans**, **Boards** (canvas documents), **Studio** (rooms and versions), **Videos**, **Exports**, **People** (0065 roles, invite by phone as plan members do: `invited_phone_hash`), **Activity**.

### 5.3 Library

All the member's assets in one grid with kind chips: Saved designs, Uploads, AI images, Studio versions, Boards, Plans, Videos, Exports, Products. Each tile shows its honesty label (Made with AI, credit line, product match label). Actions per tile: Open, Add to project, Open in Studio (images with `allowed_edit` and `allowed_ai_features`), Send to Canvas, Remove from library (never deletes the original or a version).

### 5.4 Notifications

Reuses `notifications` rows and `GET /notifications` (exists). New event codes for Track G (proposed, added to `packages/contracts/src/events.ts` and the notification catalogue by the prompt that needs them): `ai_run_done`, `export_ready`, `video_ready`, `canvas_comment_added`, `project_invite`. Each has a deep link (`routeForLink` in `@tatva/core`). Quiet hours from `users.push_quiet_hours` apply.

### 5.5 Account

Profile (name, email, city), roles and switch (`PATCH /me/active-role`), sessions (`GET /auth/sessions`), notification preferences, privacy and consent (`/me/consents`, `legal/notices/current`), interests, blocked people, credits and usage (G-24), delete account (OTP re-ask, 14-day grace, exists on the phone).

## 6. Entry points into each module

| Module | Web entry | Phone entry | Needs |
|---|---|---|---|
| Collections | Rail "Collections"; Home tile "Find ideas" | Ideas tab, Collections segment | `features.collections` (proposed) |
| Studio | Rail "Studio"; Home tile "Redesign a room I have"; Library tile action "Open in Studio" | Home tile; `ai/workspace/index.tsx` | `ai_workspace`; image key for generation (D-EC-03) |
| Canvas | Rail "Canvas"; project Boards tab; "Send to Canvas" on any asset | Ideas tab Boards segment; `boards/[id]/canvas` (A4 today, G-17 later) | `features.canvas_web` (G-13), phone `boards` |
| Plans | Rail "Plans"; Home tile "Plan a new house" | Home tile; `plans/index.tsx` (viewer) | `plan_generation`, `plan_app_viewer` |
| Video | "Animate" on an image asset or canvas frame; project Videos tab | Same actions on the phone (G-18 decides phone scope) | `features.video` (proposed, G-18); provider per D-G-07 for AI video |
| Products | Home tile "Find products" | Ideas tab Products segment | `catalogue` |
| Professionals | Home tile "Find a professional" | Discover tab | none |

## 7. States

### 7.1 Loading

Skeletons for content, matching the final layout (`Skeleton` exists on both platforms). Jobs show server stages only; after the expected time passes, "We'll tell you when it's ready" (002 spec 7.1 `taking_longer`). Leaving a screen never cancels a job.

### 7.2 Empty (new lists; wording follows the 002 spec pattern)

| Screen | Title | Body | Action |
|---|---|---|---|
| Projects | No projects yet | A project keeps your saved ideas, room designs, boards and plans together. | Start a project |
| Library | Nothing saved yet | Save designs from Collections or keep versions from Studio. They appear here. | Find ideas |
| Project assets | This project is empty | Add a saved design, a photo of your room or a plan. | Add to project |
| Notifications | No notifications | We'll tell you here when a design or export is ready. | none |
| Videos | No videos yet | Pick an image in this project and choose Animate. | Choose an image |

### 7.3 Errors

Use 002 spec 7.3 exactly: offline, server problem ("Something went wrong on our side. Your work is saved."), not found or private ("This link is private or has expired."), not allowed ("You don't have access to this. Ask the owner to share it."), limit reached, AI failed or timed out. Errors are icon plus words, never colour alone. Web pages report to Sentry (G-03 adds it; none today); the phone already reports when `EXPO_PUBLIC_SENTRY_DSN` is set.

### 7.4 Not set up yet and switched off

"Not set up yet" sits where the result would be; the steps before it still work and save (002 spec 7.5). Switched-off features have no entry point; a deep link opens "This part of Tatva isn't available yet." with Go home (002 spec 7.6).

### 7.5 Offline

Phone: keeps today's rule (writes disabled offline, MVP-D-053), except the Canvas editor, which already saves to the device and retries (`apps/mobile/src/lib/editor/save.ts`). Web: Plan Studio keeps IndexedDB; Canvas web keeps a local copy and syncs (`09_CANVAS.md` section 9). Lists show the cached copy with "You're offline" banner.

## 8. Web and phone parity

"Full" means the same capability; "View" means read only; "Later" names the prompt; "No" is a decision.

| Capability | Web today | Phone today | Web target | Phone target | Decision or prompt |
|---|---|---|---|---|---|
| Sign in | Phone code behind `WEB_MEMBER_SIGNIN` | OTP | Full | Full | G-03 |
| Onboarding and consent | None | Full | Full | Full | G-04 |
| Home with ask and Continue | None | Full | Full | Full | G-03 |
| Projects and Library | None | Home projects screen only | Full | Full | G-10 |
| Notifications | None | Full | Full | Full | G-03 |
| Account settings | Sessions only | Full | Full | Full | G-03 |
| Collections browse and detail | Ideas and Studio pages, unlinked | Ideas feed, Studio ST-01 to ST-05 | Full | Full | G-07, G-08 |
| Save and share designs | None | Boards | Full | Full | G-07, G-10 |
| Studio workspace | Full (ARD 04A) | Full (ARD 04B) | Full plus mask edit | Full plus mask edit | G-12 |
| Canvas | None | A4 board editor | Full infinite canvas | Editor for frames and boards, touch subset | G-13, G-17 |
| Canvas realtime | None | None | When D-G-06 approved | View presence only | G-16 |
| Plans editor | Full (browser) | Viewer, read only | Full | View (editing on phone needs F-7 for 3D) | G-22 |
| 3D view | Full (`View3D.tsx`) | Iso only | Full | Later (F-7) | G-22 |
| Video create | None | None | Full | Submit and view | G-18 |
| Professional exports (DXF, IFC, BOQ) | DXF, sheets, BOQ quantities | None | Full | View and share | G-23 |
| Supplier area | Full (`/supplier/*`) | No (D-EC-14) | Full | No | D-EC-14 |
| Messages | None | Full | Later (outside Track G) | Full | 38 plan |
| Professional portfolio editing | None | Full | Later | Full | outside Track G |
| Credits and usage | None | None | Full | View | G-24 |

## 9. Acceptance (summary)

1. Web and phone show the same five destinations, with layouts per screen size.
2. Every module entry in section 6 appears only when its switch is on, and opens a working screen.
3. Every new list has loading, empty, error and content states; key-dependent screens add "Not set up yet".
4. Projects and Library read from the project spine; removing a library item never deletes an original or a version.
5. The parity table in section 8 is re-checked at G-27 and any "Full" that is not true is recorded.
6. Phone checks are done on the founder's iPhone (TestFlight) and the low-end Android phone, never on a laptop simulator.
