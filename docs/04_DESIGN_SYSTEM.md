# 04 Tatva design system (Track G foundation)

Written 24 Nov 2026 for prompts G-01 (design system foundation), G-02 (icon system) and decision D-G-09 (dark mode) in `docs/00_MASTER_PLAN.md`. Planning only: no code changed by this document.

Companion files: `docs/design-system/ICON_SPECIFICATION.md` (icons) and `docs/design-system/COMPONENT_INVENTORY.md` (what exists, what it becomes). Evidence comes from the code audit of 24 Nov 2026 (design audit and web audit in the G-series scratch work), `packages/tokens/src/tatva-tokens.json`, `packages/tokens/css/tatva-tokens.css`, `docs/design-system.md` and `TATVA-DOCS/14-MVP-DEFINITION/06-TATVA-DESIGN-SYSTEM.md` (called "06" below).

**Labels used in this file.** "Shipped" means the value is in the token files today. "Proposed" means a value this plan recommends and G-01 builds; it is not yet in code and can be changed by the founder. Contrast ratios are computed with the WCAG 2.2 relative luminance formula (the same formula as `packages/tokens/src/contrast.ts`); none is estimated.

## 1. Visual direction

Tatva should look like an architecture monograph that happens to be software: ivory paper, dark forest ink, one antique gold accent, a serif that carries the titles, generous margins, and photographs of real rooms doing the talking. Calm by default, precise when you are working.

### 1.1 Rules: do

1. Let typography build the hierarchy. A page has one display or title-1, then sizes step down; weight changes are 400 to 500 only.
2. Let images carry the colour. Interface chrome stays ivory, ink and forest so that photographs of rooms read true.
3. Separate with space and tone first, a 1 px hairline second, a shadow last (only for things that float).
4. Use the fixed image ratio set (section 9) and the 12-column grid (section 7). Alignment is the decoration.
5. Use one filled primary action per view. Everything else is secondary, tertiary or an icon button.
6. Use gold sparingly and only where it passes contrast: on forest, or as a non-text mark on ivory in its deep tone.
7. Write status as colour plus icon plus words, every time.
8. Keep motion short and causal: it shows where something came from or went.
9. Show real product output (real renders, real plans, real professionals' work) in marketing and empty states.

### 1.2 Rules: do not

| Do not | Why | Instead |
|---|---|---|
| Build a generic AI dashboard (KPI tiles, sparkline grid, purple accent) | Reads as a template, not a design brand | Editorial lists, tables with clear columns, one summary sentence |
| Use gradients for decoration | Shipped code has none; keep it that way | Flat tone; the one image overlay token for captions on photos |
| Round everything | "Random rounded cards" is the look the founder rejects | Radius rules in section 8 |
| Use glassmorphism or backdrop blur | Cheap on low-end Android, illegible over photos | Solid surfaces, the scrim token |
| Use oversized icons (40 px and up as decoration) | Shouts; the shipped empty state uses a 64 px icon circle | Icons at 16 to 24 for function; images or type for emphasis |
| Repeat identical card grids page after page | Monotony; hides what matters | Vary the rhythm: a lead image, a ruled list, a two-up, a full-bleed band |
| Use emoji as icons | Platform-dependent, off-brand | Tatva icons (ICON_SPECIFICATION) |
| Add random decoration (blobs, dots, squiggles) | Noise | Rules, numbers, captions, whitespace |
| Use generic AI illustrations | Untrue to the product | Real photographs, plan drawings, product output |
| Animate on scroll, loop, or bounce | Distracts and costs battery | Motion rules in section 12 |
| Draw borders round every block | Boxes inside boxes | Space and tone; hairlines only where an edge is needed |
| Keep Lucide as the visual identity | Generic open-source look | Tatva icon system (G-02) |

## 2. What to keep from the shipped tokens, and what to change

| Keep (shipped) | Evidence |
|---|---|
| Ivory grounds (`chalk-1 #F9F6EE` to `chalk-3`), warm ink (`ink-1 #1E1D1A`) and warm neutrals | `tatva-tokens.css` primitives |
| The forest, ivory and antique gold set (`ws-green #1A3830`, `ws-ivory #F0EAD6`, `ws-gold #C9A87A`, `ws-gold-deep #9C7B4C`) and its scoped theme with contrast tests | `tatva-workspace.css`, `workspace-theme.test.ts` |
| Spectral (display) and IBM Plex Sans (text), weights 400 and 500 | `font.family`, shipped woff2 and TTF files |
| Zero gradients except the image caption overlay, zero blur | Audit: 0 `linear-gradient` in CSS or TSX, 0 `backdrop-filter`, 0 `BlurView` |
| Two shadows, border-first surfaces | `shadow.soft`, `shadow.lift`; 06 section 9 |
| 4 px spacing base and the scale 0 to 80 | `space.*` |
| Three-tier tokens (primitive, semantic, component), the JSON source, `generate.mjs --check`, the token lint | `packages/tokens`, `scripts/lint-tokens.mjs` |
| Status map with icon and label; reduced-motion kill switch | 06 section 3.6; `globals.css` |

| Change (proposed) | From (shipped) | To (proposed) | Decision |
|---|---|---|---|
| Default action colour | Bronze `#7D5D2E` with white text | Forest `#1A3830` with ivory text product-wide; bronze kept as a primitive for print and website parity | New register entry proposed as D-G-11 |
| Radius | 9999 pills, 20 card, 16 image, 14 field, 12 tile, 4 xs | 0, 4, 8 only (section 8), circles for avatars | New register entry proposed as D-G-12 |
| Phone gutter | 20 px | 16 px | Part of G-01 |
| Type scale | 10 roles, display tops out at 40 px desktop | Adds display-xl and display-l for editorial pages, plus pull quote and caption credit roles | Part of G-01 |
| Grid | Gutters and max widths, no column tokens | 12-column grid tokens with column gaps per breakpoint | Part of G-01 |
| Image ratios | Ad hoc (4/3 used 16 times on web, 13 on phone) | Fixed set 4:5, 3:2, 16:9, 1:1, 21:9 | Part of G-01 |
| Empty state anatomy | 64 px icon in a circle, title-2, one line, one action | No icon circle; eyebrow, title, one line, one action, optional real image | Part of G-01 |
| Dark set | None (ember primitives for the image viewer only) | Full semantic dark set, shipped off | D-G-09 (default: build, ship off) |
| Icons | Lucide, round caps | Tatva icons, square caps and mitred joins | G-02 |
| Main CSS file | Hand-kept; only primitive colours parity-tested | Generated from the JSON like the theme files | Part of G-01 |
| JSON header | "PROPOSED, depends on MVP-D-006" | Status updated once D-G-11 is recorded | Founder |

## 3. Typography

Families: Spectral for display roles, IBM Plex Sans for everything else, IBM Plex Sans Devanagari for Hindi (section 15). Weights 400 and 500. Spectral 400 is proposed for the two new display sizes only, because a 500 serif at 56 px and above looks heavy; it adds one font file (size not yet measured). No italic; no monospace.

All role values below are **proposed**. Where a value equals the shipped token it is marked "(shipped)". Phone applies below 1024 px, desktop at 1024 px and above, as today. Tracking is 0 unless stated; the shipped tokens removed display tracking (D-P2-06), and this plan reintroduces a small negative tracking only at 48 px and above, where Spectral sets loose.

| Role | Family, weight | Phone size / line | Desktop size / line | Tracking | Use |
|---|---|---|---|---|---|
| `display-xl` | Spectral 400 | 40 / 44 | 72 / 76 | -0.015em | Editorial hero, one per page, website only |
| `display-l` | Spectral 400 | 36 / 40 | 56 / 60 | -0.01em | Section openers on editorial pages, collection covers |
| `display` | Spectral 500 | 32 / 36 (shipped) | 40 / 44 (shipped) | 0 | App first-run, page openers in app |
| `title-1` | Spectral 500 | 26 / 32 (shipped) | 32 / 36 (shipped) | 0 | Screen title |
| `title-2` | Spectral 500 | 21 / 28 | 24 / 30 | 0 | Section title, dialog title, card title |
| `title-3` | Plex Sans 500 | 18 / 24 (shipped) | 18 / 24 (shipped) | 0 | Panel and sheet title, list group title |
| `pull-quote` | Spectral 500 | 22 / 30 | 28 / 36 | 0 | Editorial quotes, designer statements |
| `body-lg` | Plex Sans 400 | 17 / 28 (shipped) | 18 / 30 | 0 | Reading text on editorial and profile pages |
| `body` | Plex Sans 400 | 15 / 22 (shipped) | 15 / 22 (shipped) | 0 | Default UI text |
| `small` | Plex Sans 400 | 14 / 20 | 14 / 20 | 0 | Metadata, helper text, dense tables (console default) |
| `caption` | Plex Sans 400 | 13 / 20 (shipped) | 13 / 20 (shipped) | 0 | Image captions, timestamps |
| `credit` | Plex Sans 400, `text-tertiary` | 13 / 16 | 13 / 16 | 0 | Photo credit line under a caption |
| `label` | Plex Sans 500 | 15 / 20 (shipped) | 14 / 20 | 0 | Buttons, tabs, nav, field labels |
| `label-sm` | Plex Sans 500 | 13 / 16 | 13 / 16 | 0 | Dense toolbars, chips, table headers |
| `eyebrow` | Plex Sans 500, uppercase | 12 / 20 (shipped) | 12 / 20 (shipped) | 0.12em (shipped) | Overline above a serif title |
| `numeric` | Plex Sans, `tabular-nums lining-nums` | inherits | inherits | 0 | Measurements, prices, counts, dimensions |

Rules:

1. Spectral only at 21 px and above and only for titles and quotes; never in buttons, fields, tables or navigation (06 rule kept).
2. At most two sizes above 24 px on one screen; display-xl appears once per page.
3. Minimum text 13 px; body on touch screens 15 px or more.
4. Running text at most 34em wide (`layout.measure`, shipped); titles `text-wrap: balance`, paragraphs `text-wrap: pretty` (shipped).
5. Measurements are always `numeric` with a thin space before the unit where the platform supports it (for example "3 200 mm" or "10' 6\""), following the plan engine's unit setting.
6. Indian digit grouping for counts and money (1,00,000), as 06 section 4.3.

## 4. Colour

### 4.1 Primitives

Shipped primitives stay as they are (48 names; see `tatva-tokens.json`). Proposed additions are for the dark set only (section 4.4). No new light primitive is needed: the forest set already exists as `ws-*`. G-01 renames `ws-*` to brand names so they are no longer "workspace only" (proposed): `forest` (`#1A3830`), `forest-hover` (`#24463C`), `ivory-ws` (`#F0EAD6`), `ivory-ws-2` (`#E6DFC8`), `gold` (`#C9A87A`), `gold-deep` (`#9C7B4C`), `forest-ink-2` (`#4E5F57`). The old names stay as aliases for one release.

### 4.2 Semantic roles

Semantic roles are the 57 leaves shipped today (`bg`, `surface`, `text`, `border`, `action`, `focus`, `status`, `verified`, `viewer`, `selection`, `overlay`). Screen code uses only these. Proposed default mapping after D-G-11:

| Role | Default theme (proposed) | Workspace theme (shipped) |
|---|---|---|
| `bg-page` | `chalk-1 #F9F6EE` | `#F0EAD6` |
| `surface-raised` | `#FFFFFF` | `#FFFFFF` |
| `text-primary` | `ink-1 #1E1D1A` | `#1A3830` |
| `text-link` | forest `#1A3830` | `#1A3830` |
| `action-primary-bg` | forest `#1A3830` | `#1A3830` |
| `action-primary-text` | `#F9F6EE` | `#F0EAD6` |
| `border-selected`, `focus-ring` | gold-deep `#9C7B4C` | `#9C7B4C` |
| accent (new role `accent-mark`, proposed) | gold-deep on ivory, gold on forest | same |

### 4.3 Workspace scope

The workspace theme stays a scoped block (`[data-tatva-theme="workspace"]` on web, `workspaceColor` on phone). If D-G-11 adopts forest as the default, the workspace scope shrinks to the differences that remain (the deeper ivory ground `#F0EAD6` and forest text) and is kept for the Studio and AI workspace, where a slightly warmer, quieter page helps long sessions. Gold rules from `workspace.module.css` become system rules: gold `#C9A87A` only on forest (5.67:1); gold-deep `#9C7B4C` for non-text marks on ivory (3.26:1 on `#F0EAD6`, 3.63:1 on `#F9F6EE`); gold never as text on ivory (1.86:1, fails).

### 4.4 Proposed dark set (behind D-G-09)

Built in G-01, shipped off. Enabled only when the founder records D-G-09 as "on". Web: `@media (prefers-color-scheme: dark)` plus `[data-theme="dark"]` override; phone: `useColorScheme` with an app setting. All values proposed.

| Role | Value | Role | Value |
|---|---|---|---|
| `bg-page` | `#1E1D1A` (ember-bg) | `text-primary` | `#F3EEE7` (ember-text) |
| `bg-subtle` | `#26241F` (ember-bg2) | `text-secondary` | `#BEB4A9` (ember-text2) |
| `bg-sunken` | `#161513` (new, no text on it) | `text-tertiary` | `#A89E92` (new) |
| `surface-card` | `#2A2723` (ember-surface) | `text-disabled` | `#6E675E` (new) |
| `surface-raised` | `#33302B` (new) | `text-link`, `focus-ring` | gold `#C9A87A` |
| `border-subtle` | `#3E3933` (ember-border, decorative only) | `action-primary-bg` / hover / pressed | `#C9A87A` / `#D4B68C` / `#B8966A` |
| `border-control` | `#8A8073` (new) | `action-primary-text` | `#1E1D1A` |
| `status-success` text / fill | `#6CC398` / `#1D3329` | `status-warning` text / fill | `#E0A957` / `#3A2C17` |
| `status-danger` text / fill | `#EC8A7D` / `#3D221E` | `status-info` text / fill | `#8DB4D4` / `#1C2C38` |

Photographs and renders are never colour-inverted or dimmed in dark mode.

### 4.5 Contrast rule and test

Rule: WCAG 2.2 AA. Text 4.5:1; large text 3:1. WCAG counts 24 px, or about 18.7 px bold, as large; Tatva ships no bold weight, so only 24 px and above counts as large. Non-text (control boundaries, focus indicators, meaningful icons) 3:1. Disabled text is exempt but must carry a reason line.

Test (proposed for G-01): one file `packages/tokens/src/contrast-pairs.test.ts` reads a declared list of pairs per theme (`default`, `workspace`, `dark`) and fails if any pair is below its threshold. Every new semantic token must add its pairs. The default pairs in 06 section 3.4 and the workspace pairs in `workspace-theme.test.ts` move into this one list. Computed values for the pairs this plan adds:

| Theme | Foreground on background | Ratio | Needed | Result |
|---|---|---|---|---|
| Default | forest `#1A3830` on `#F9F6EE` | 11.77 | 4.5 | Pass |
| Default | `#F9F6EE` on forest | 11.77 | 4.5 | Pass |
| Default | gold-deep `#9C7B4C` on `#F9F6EE` (non-text) | 3.63 | 3.0 | Pass |
| Default | gold-deep as text on `#F9F6EE` | 3.63 | 4.5 | Fail: never text |
| Default | forest on `brand-soft #EFE6D6` | 10.26 | 4.5 | Pass |
| Workspace | `#1A3830` on `#F0EAD6` / `#FCFAF7` / `#E6DFC8` | 10.56 / 12.20 / 9.53 | 4.5 | Pass |
| Workspace | `#4E5F57` on `#F0EAD6` / `#E6DFC8` | 5.63 / 5.08 | 4.5 | Pass |
| Workspace | `#6B675F` on `#F0EAD6` | 4.68 | 4.5 | Pass (narrow) |
| Workspace | `#F0EAD6` on `#1A3830` / `#24463C` | 10.56 / 8.65 | 4.5 | Pass |
| Workspace | gold `#C9A87A` on forest | 5.67 | 4.5 | Pass |
| Workspace | `#7C7466` control border on `#F0EAD6` | 3.84 | 3.0 | Pass |
| Workspace | success / warning / danger / info text on `#F0EAD6` | 4.77 / 4.91 / 7.41 / 5.86 | 4.5 | Pass |
| Dark | text primary on page / card / raised | 14.60 / 12.88 / 11.38 | 4.5 | Pass |
| Dark | text secondary on page / card / raised | 8.26 / 7.28 / 6.44 | 4.5 | Pass |
| Dark | text tertiary on page / card / raised | 6.40 / 5.64 / 4.99 | 4.5 | Pass |
| Dark | gold link on page / card | 7.52 / 6.63 | 4.5 | Pass |
| Dark | ink on gold action / hover / pressed | 7.52 / 8.72 / 6.11 | 4.5 | Pass |
| Dark | control border on card / page | 3.83 / 4.35 | 3.0 | Pass |
| Dark | success / warning / danger / info on page | 7.94 / 8.01 / 6.82 / 7.71 | 4.5 | Pass |
| Dark | success / warning / danger / info on own fill | 6.35 / 6.43 / 5.88 / 6.55 | 4.5 | Pass |
| Dark | ink on danger fill (destructive button) | 6.82 | 4.5 | Pass |
| Dark | disabled `#6E675E` on page | 3.02 | exempt | Reason line required |

## 5. Spacing

Shipped scale kept: 0, 2, 4, 8, 12, 16, 20, 24, 32, 40, 48, 56, 64, 80. Proposed additions for editorial section rhythm: 96, 128, 160 (web public pages only).

Rules: inside a component use 4 to 24; between related groups 24 to 40; between page sections 56 to 160 on editorial pages and 32 to 56 in the app. Vary section gaps on purpose (06 rule kept). Never a value outside the scale (lint).

## 6. Breakpoints

| Name | Range | Navigation |
|---|---|---|
| `compact` | below 768 | Phone app bar and floating tab bar; web top bar with menu |
| `md` (shipped) | 768 to 1023 | Top navigation |
| `lg` (shipped) | 1024 to 1279 | Top navigation; console sidebar |
| `xl` (shipped) | 1280 to 1535 | as lg |
| `2xl` (proposed) | 1536 and above | as lg; editorial pages grow to 1440 |

## 7. Grid (proposed)

| Breakpoint | Columns | Page margin | Column gap | Max width |
|---|---|---|---|---|
| compact | 4 | **16** | 16 | fluid |
| md | 8 | 32 | 24 | fluid |
| lg | 12 | 40 | 24 | 1280 app, fluid console |
| xl | 12 | 64 (shipped) | 32 | 1280 app, 1440 editorial |
| 2xl | 12 | 80 | 32 | 1440 editorial, 1280 app |

Rules: tokens `layout.columns`, `layout.margin`, `layout.column-gap` per breakpoint, written in generated CSS as custom properties with hand-written media queries (custom properties cannot drive media queries, as the shipped file notes). Images may bleed to the viewport edge on compact screens and on editorial bands. Reading text sits in 6 to 8 columns at lg and above, never the full 12. Console stays fluid with the sidebar. Studio and canvas are full-viewport tools: they use the panel widths in section 10.7, not the grid.

## 8. Radius (proposed, D-G-12)

Three values only, plus circles.

| Value | When | Examples |
|---|---|---|
| 0 (square) | Anything architectural or image-led: images, image containers, cards that are mostly image, editorial blocks, tables, panels, sidebars, top bars, canvas frames, plan sheets, full-bleed bands, side sheets | Collection covers, gallery tiles, inspector panel |
| 4 | Small controls: buttons, icon buttons, inputs, selects, chips, tags, checkboxes, segmented controls, tooltips, menu item highlight, focus ring corner | Primary button, search field |
| 8 | Floating surfaces that sit above the page: dialogs, popovers, menus, context menus, toasts, phone bottom sheet top corners, phone floating tab bar | Context menu, share dialog |
| 50 % | Avatars, radio dots, the switch thumb and track, status dots | Professional avatar |

Never: radius on one side of a square image, a radius larger than 8 on a rectangle, different radii on siblings, pill-shaped buttons. The phone floating tab bar is a recorded pill today (D-TB decisions in `docs/floating-tab-bar.md`); moving it to 8 needs the founder's yes under D-G-12. Token names: `radius.none`, `radius.control`, `radius.float`, `radius.round`; shipped names (`ctl`, `img`, `card`, `tile`, `field`, `xs`) become aliases and then go.

## 9. Shadows and elevation

Four levels, mostly tone and hairline; only two use a shadow (both shipped).

| Level | Treatment | Use |
|---|---|---|
| 0 Flat | Same tone as the page, no edge | Text, editorial blocks, image tiles |
| 1 Edge | 1 px `border-subtle` hairline or a tone step (`bg-subtle`) | Panels, tables, form groups, cards that need an edge |
| 2 Float | `shadow.soft` (shipped) plus hairline | Top bar after scroll, floating tab bar, toolbars over the canvas, chrome over photographs |
| 3 Overlay | `shadow.lift` (shipped) plus hairline, with scrim when modal | Dialog, sheet, menu, popover, toast |

Rules: a card never gets a shadow at rest; hover lift on pointer devices only, and only on image tiles that open something. No shadow on the image viewer. Phone keeps the shipped `elevation` mapping (2 and 8).

## 10. Image containers

### 10.1 Ratio set (proposed tokens `ratio.*`)

| Token | Ratio | Use |
|---|---|---|
| `portrait` | 4:5 | Idea tiles, boards, phone feeds, professional portraits |
| `landscape` | 3:2 | Room photographs, project covers, product hero |
| `wide` | 16:9 | Video, renders, walkthrough frames, before and after |
| `square` | 1:1 | Products, swatches, materials, avatars |
| `panorama` | 21:9 | Editorial bands, collection headers on desktop |

Migration: shipped 4:3 frames move to 3:2; 3:4 frames move to 4:5; `IdeaTile` keeps its 3:4 to 4:3 clamp in masonry until G-07 decides whether discovery feeds use free ratios. Plan drawings and canvases are not image containers.

### 10.2 Art direction

One component per platform (`ImageFrame`, proposed) takes a `ratio`, a focal point (x, y as 0 to 1, stored with the asset), and optional per-breakpoint ratios (for example 4:5 on phone, 21:9 on desktop). Crop is display-time (`object-fit: cover` with `object-position` from the focal point), as `CroppedImage` already does on the phone. Square corners. Captions sit below the image, not on it, except in full-bleed hero bands where the shipped `overlay.image` token is used.

### 10.3 Placeholder

Thumbhash blur while loading (phone `IdeaTile` already does this). Web decodes the thumbhash to a tiny data URL on the server and sets it as the background; phone moves to `expo-image`, which accepts a thumbhash placeholder. Where an asset has no thumbhash, the frame shows `bg-sunken` at the correct ratio. Never a spinner inside an image frame. Missing or failed image: `bg-sunken` with the `image-missing` icon at 20 px and the alt text as a caption.

### 10.4 Captions and credits

Caption in `caption` role, `text-secondary`, up to two lines. Credit line in `credit` role beneath: "Photo: name" or "Render: Tatva AI" (AI output is always labelled, per D-G-03). Licence-bound images show the credit their licence requires (rules owned by the content licensing code). Alt text is required for content images; decorative images use empty alt.

## 11. Components

States for every interactive component follow 06 section 12.1 (default, hover, focus-visible, pressed, disabled with reason, loading, error, success). Proposed: the web gains the pressed state it lacks (2 `:active` rules today). All sizes below are proposed unless marked shipped. "Touch" means phone and tablet; "pointer" means desktop web.

| Component | Spec |
|---|---|
| Button | Variants: primary (forest fill, ivory label), secondary (1 px `border-control`, ink label), tertiary (text only, forest), destructive (danger fill), on-image (ivory fill, ink label). Sizes: sm 32 pointer-only, md 40, lg 48; touch minimum 44 (shipped heights 40/48/56 map to md, lg and a new `xl` 56 for phone primary). Radius 4. Label role `label`; icon 20 (16 in sm) before or after, gap 8. Loading keeps width and label, adds `aria-busy`. One primary per view. |
| Icon button | Square, radius 4. Sizes 32 (pointer dense toolbars), 40, 44 (touch, shipped). Glyph 20 (16 at 32). Variants plain, outline, filled, on-image (shipped on phone). Selected uses the filled glyph and `surface-selected`. Always an accessible name; on web the name is also the tooltip. |
| Input | Height 40 pointer, 48 touch (shipped 52 on phone stays until G-01 measures). 1 px `border-control`, radius 4, `surface-raised` fill. Label above in `label`, helper below in `small`, error below with `status-attention` icon and text. Focus: 2 px ring plus 3 px halo (shipped). Units shown as a suffix inside the field for measurements. |
| Dropdown / select | Simple forms: native `<select>` on web, sheet picker on phone (shipped). Searchable or rich: listbox popover (radius 8, level 3), rows 32 pointer and 44 touch, max 8 rows visible then scroll, type-ahead, selected row shows `check`. Phone always uses a sheet. |
| Menu and context menu | One primitive. Radius 8, level 3, hairline, padding 4, rows 32 pointer and 44 touch, 16 px icon left, shortcut right in `text-tertiary`, hairline separators, at most one submenu level, destructive items last in danger text. Opens on click, right-click, Shift+F10 and the Menu key; phone opens a sheet on long-press. Keyboard: arrows, Home, End, type-ahead, Esc returns focus. Replaces Plan Studio `ContextMenu`, `SimpleMenu`, `ProjectMenu` and the phone `OverflowMenu`, `ComposerMenu`, `TileMenu`. |
| Tooltip | Web only. `surface-inverse` with `text-on-inverse`, `small` role, radius 4, max width 240, offset 8. Shows after 400 ms hover or at once on keyboard focus; hides on Esc, blur or pointer out. Holds the accessible name plus shortcut. Never the only place for information. Replaces the 175 `title=` attributes. |
| Sidebar | Width 240 (shipped), collapsed 56. Square, level 1 edge on the right. Items 36 pointer, 44 touch, icon 20, `label` role. Active: `text-primary`, 2 px forest indicator at the leading edge, no filled pill. Group headings in `eyebrow`. Drawer below 1024 with focus trap (shipped in `AdminShell`). |
| Top navigation | Public web: height 64, 76 at 1280 (shipped); wordmark (SVG from G-02) left, 4 to 6 links, one action right; level 0 at top, level 2 after scroll. App and Studio top bar: 48, square, hairline bottom, project name and breadcrumb left, mode switch centre, share and account right. |
| Tabs | Underline tabs: `label` role, 2 px indicator (shipped), no pill tabs. Segmented control for 2 to 4 view switches: radius 4, one hairline frame, selected segment `surface-selected`. Arrow keys move, Home and End jump. |
| Dialog | Native `<dialog>` on web (shipped). Width 480 (shipped) or 640 wide. Radius 8, level 3, padding 24, title in `title-2`, footer right-aligned with primary last. Destructive dialogs use `alertdialog` and name the thing being deleted. Esc and scrim close unless there is unsaved input. |
| Sheet | Phone bottom sheet (shipped `BottomSheet`): top radius 8, drag handle, max 90 % height, `tabletPanel` from 768 (shipped). Web side sheet (proposed): from the right, 400 or 480 wide, square, level 3, for inspectors and detail panels. |
| Toast | `surface-inverse`, radius 8, level 3, max width 400, one line plus an optional action. 4000 ms (shipped); with an action, 8000 ms and paused on hover or focus (proposed). Phone above the tab bar; desktop bottom left. `role="status"`. Never for errors that block work; use a banner. |
| Loading | Skeletons match the final layout block for block at the real ratios, in `bg-sunken`, square corners except where the final element is rounded. No shimmer; a single opacity pulse (1.2 s, proposed) removed under reduced motion. Show a skeleton only if loading passes 300 ms (proposed). Spinners only inside buttons and icon buttons. Jobs longer than a few seconds (AI generation, renders, exports) show stage text and progress, never an endless spinner. |
| Empty state | First use: eyebrow, `title-2`, one sentence on what this place is for, one primary action, optional real example image in a ratio frame. No icon circle. No results: say what was searched, offer to clear filters. |
| Error state | Says what happened in plain words, what the person can do, and offers Retry when retry can work. Includes a short reference code in `credit` role for support. Danger tone only for the icon and title, not the whole block. Inline errors use a banner (shipped `Banner`) above the affected content. |
| Not set up yet | For features switched off or missing configuration (shipped `NotAvailable`, `NotSetUp`): neutral tone, `status-unavailable` icon, says what is not ready without promising a date. Staff see which setting is missing; members never see configuration words. No retry button. |
| Data states | Every data view handles: loading, empty (first use), empty (no results), partial (some items failed, with count), error, offline (cached data with "Last updated" time), refreshing (keeps content, small inline indicator), permission denied (shipped `RoleLocked`), not set up. Layout never jumps on refresh. |

### 11.1 Studio and canvas panels (proposed)

Left tool rail 48 wide with 32 icon buttons; left panel 280; right inspector 320; bottom timeline or level bar 40. Panels are square, level 1 edge, `bg-subtle`. Toolbars floating over the canvas are level 2 with radius 8.

## 12. Motion

Shipped tokens kept: easing `micro cubic-bezier(.2,0,0,1)` and `enter cubic-bezier(.16,1,.3,1)`; durations press 120, colour 150, hover 180, page 200, lift 220, sheet 240 (exit 180), toast 4000 ms. Proposed: `exit` easing `cubic-bezier(.4,0,1,1)` and `canvas` 0 ms for direct manipulation (dragging, panning, zooming follow the pointer with no easing).

Rules: motion shows cause and continuity only; nothing loops; no scroll-triggered reveals in the app; editorial pages may use one short fade (200 ms) per section at most (proposed); no layout animation on data refresh; under `prefers-reduced-motion` every transition becomes 0.01 ms, the press scale is removed and spinners become a static "Loading" label (shipped behaviour on phone, partly on web).

## 13. Accessibility baseline

Target: **WCAG 2.2 AA** (moving up from 06's 2.1 AA). This is a design and engineering target, not a compliance claim; no audit has been done.

| Area | Rule |
|---|---|
| Contrast | Section 4.5, tested in CI for every pair |
| Focus | 2 px ring, 3 px offset, never removed; not hidden by sticky bars or panels (2.4.11) |
| Target size | 44 by 44 on touch (product rule); at least 24 by 24 with spacing on pointer-only dense toolbars (2.5.8) |
| Dragging | Every drag on canvas, plan and sliders has a non-drag alternative: arrow keys, numeric input or a menu command (2.5.7) |
| Keyboard | Every flow operable by keyboard; menus, dialogs and sheets trap and return focus; canvas tools have shortcuts listed in the shortcut sheet (shipped registry in Plan Studio becomes system-wide) |
| Status | Colour plus icon plus words |
| Forms | Visible labels, errors in text, no re-entry of data already given (3.3.7); sign-in by OTP without memory tests (3.3.8) |
| Language | `lang="en-IN"`, `lang="hi"` for Hindi content |
| Motion | Section 12 |
| Testing | axe checks in Playwright on the console kit page and the web kit gallery in each state (proposed G-01); `axe-core` is already a dev dependency with `e2e/plan-a11y.spec.ts` |

## 14. Consolidation: one web kit, one phone kit

Today there are five parallel primitive sets on the web side (console `components/ui`, the public shell classes, the Plan Studio private kit in a 4,542-line `studio.module.css`, the AI workspace scoped kit, and the marketing site in `tatva-website`) and ten feature-local kits on the phone beside the root primitives. Full table: `COMPONENT_INVENTORY.md`.

Target (proposed):

- `packages/ui-web`: React DOM components with CSS modules, tokens only. Seeded from `apps/web/src/components/ui/`, `states/` and the layout shells.
- `packages/ui-native`: React Native components, seeded from `apps/mobile/src/components/*.tsx` root files.
- Same component names and same prop names in both (`Button` with `variant`, `size`, `loading`, `loadingLabel`, `disabled`, `disabledReason`, `icon`, `iconAfter`); shared prop types in a small `packages/ui-types` so a mismatch fails type checking.
- `packages/icons` (G-02) feeds both.

Order (proposed, each step keeps the app working):

1. Freeze: a lint rule warns on new button, menu, dialog or toast components outside the kits.
2. Move web `ui/` into `packages/ui-web` unchanged; apps import from the package.
3. Add the missing web primitives: `IconButton`, `Menu` (with context menu), `Tooltip`, `Sheet`, `Popover`, `Listbox`, `SegmentedControl`, `ImageFrame`.
4. Apply the new radius, type and colour tokens in the kits only; screens change through the kits.
5. Migrate console (88 of 119 files already use `ui/`).
6. Migrate public `/site` pages (2 of 56 use `ui/` today), then the AI workspace and Wall Studio.
7. Migrate Plan Studio (0 of 117 use `ui/`): replace `.btn*`, `Modal`, `ContextMenu`, `SimpleMenu`, `UndoToast`; rewrite `spatial-index.module.css` on tokens (130 of the 146 token-lint failures).
8. Phone: move root primitives into `packages/ui-native`, fold the ten `*Kit.tsx` files into it or into screens, switch `Image` to `expo-image`.
9. Marketing site: replaced by `apps/web` `/site` under D-G-01; no port of its Tailwind styles.

Measure: share of component files importing the kit per area, and zero local primitives at the end of G-01 follow-ups.

## 15. Devanagari font plan (proposed)

- Text roles: IBM Plex Sans Devanagari 400 and 500 (same family as the Latin text face, as 06 section 4.4 proposed).
- Display roles: Spectral has no Devanagari. Default: Plex Sans Devanagari 500 at the display sizes. Option to evaluate in G-01: an open-licence Devanagari serif for display only; a choice is made only after a side-by-side render in Hindi.
- Web: self-host woff2 with `unicode-range` for the Devanagari block so Latin pages never download it; make the shipped `:root:lang(hi)` block real with `@font-face`.
- Phone: embed with the `expo-font` plugin like the Latin fonts (D-P2-07 pattern).
- PDF: the pack already uses Noto Sans Devanagari; align it with Plex Sans Devanagari or keep Noto as the declared fallback, decided in G-01.
- Line height: check in Hindi QA that matras do not clip; any override goes in the token file under `lang(hi)`, never in screens. No value is set until measured.

## 16. Documentation and naming conventions

| Thing | Convention |
|---|---|
| Tokens | `--tv-<group>-<role>[-<state>]` on web (shipped), camelCase keys on phone (shipped) |
| Components | PascalCase, one component per file, the same name on web and phone |
| Props | camelCase, same names and meanings on both platforms; booleans read as states (`loading`, `selected`, `disabled`) |
| Variants | lower-case words (`primary`, `on-image`) |
| CSS modules | `<Component>.module.css`, class names camelCase, tokens only |
| Icons | kebab-case meaning names (`status-warning`, `door`), see ICON_SPECIFICATION |
| Docs | One page per component in `docs/design-system/components/<Component>.md`: purpose, anatomy, variants, states, accessibility, tokens used, do and do not, decision ids |
| Galleries | Web kit page (`console/(app)/kit`) and phone `dev/kit.tsx` show every variant and state; a component is not done until it is in both |
| Decisions | Recorded in `docs/decision-log.md` with a D-id, linked from the component page |
| Changes | Token and kit changes say which screens change and carry a before and after screenshot in the commit record |

## 17. Superseded documents

These documents conflict with the shipped tokens and with this plan. They are not edited here; G-01 adds a "superseded" line to their headers.

| Document | Superseded for | By |
|---|---|---|
| `TATVA-DOCS/02-DESIGN/02-TATVA-DESIGN-SYSTEM.md` | Palette (cream and gold `#B8892B`), type ("humanist sans, e.g. Inter or DM Sans"), four elevation levels, "12-col, max 1200" grid | Shipped tokens, 06, this file |
| `TATVA-DOCS/02-DESIGN/figma/01-FOUNDATIONS.md` | Palette (gold `#A97C2C`), radius ("10 px or less except pills"), four elevation levels with values, Lucide-era icon rules | Shipped tokens, 06, this file, ICON_SPECIFICATION |
| `TATVA-DOCS/14-MVP-DEFINITION/06-TATVA-DESIGN-SYSTEM.md` section 7 (radius), section 11 (icons) and section 3.7 (dark later) | Only those sections, once D-G-12, G-02 and D-G-09 land | This file, ICON_SPECIFICATION |
| `docs/design-system.md` | Partly outdated (last updated 26 Oct 2026; misses the workspace theme, Spatial panels, Wall Studio) | Updated in G-01 to point here |

Still current: 06 for component anatomy not restated here, `docs/floating-tab-bar.md` until D-G-12, `TATVA-DOCS/02-DESIGN/01-TATVA-DESIGN-BRIEF.md` for brand feeling.

## 18. Open decisions this file needs

| Proposed id | Question | Default proposed |
|---|---|---|
| D-G-11 | Forest or bronze as the product-wide action colour | Forest, bronze kept as a primitive |
| D-G-12 | Radius 0, 4, 8 only (including the phone tab bar) | Yes |
| D-G-09 (existing) | Dark mode on | Build in G-01, ship off |
