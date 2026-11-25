# Tatva icon specification (G-02)

Written 24 Nov 2026 for prompt G-02 in `docs/00_MASTER_PLAN.md`. Planning only: no code changed by this document. Parent: `docs/04_DESIGN_SYSTEM.md`. Values marked "proposed" are this plan's recommendation; the rest are facts from the code audit of 24 Nov 2026.

## 1. Why a Tatva icon system

Today the web imports `lucide-react` in 100 non-test files and the phone imports `lucide-react-native` in 170. Between them they use 199 Lucide names (112 on the web, 151 on the phone, 64 on both); one of the 199 is `LucideIcon`, a type, so there are 198 glyph names. There is no registry: each file picks its own glyph, six meanings have two glyphs, and the brand marks exist only as PNG. Lucide is coherent but generic; it must not remain the final identity.

The Tatva set keeps what works (one family, one stroke, three sizes, `currentColor`, no emoji) and replaces the drawings with an architectural line language of our own.

**How drawings are made.** Every icon is produced as SVG, either by a designer working on the grid below or by hand-authored paths written in G-02. No icon is traced from Lucide or any other set. Nothing ships as a Tatva drawing until it passes the grid checklist in section 10, and the release that removes Lucide waits until every icon in the registry has passed.

## 2. Grid

| Item | Value |
|---|---|
| Master canvas | 24 by 24 px, `viewBox="0 0 24 24"` |
| Padding | 2 px on every side |
| Live area | 20 by 20 px (from 2 to 22 on both axes) |
| Keylines (proposed) | Square 18 by 18 centred; circle 20 diameter; portrait rectangle 16 by 20; landscape rectangle 20 by 16. Shapes use the keyline that gives equal optical weight, not equal size |
| Stroke | 1.5 px at 24, centred on the path |
| Overshoot | Round shapes may touch the 20 px circle keyline; nothing crosses the padding except a square cap end, which must still sit inside the 24 canvas |

## 3. Caps, joins and corners

**Decision: square caps and mitred joins** (proposed, G-02).

Why:

1. Tatva draws plans, walls, doors and dimensions. Architectural drawing convention ends lines square and meets corners sharp; a round-cap icon next to a square-ended plan line looks like two products.
2. The radius rules in `04_DESIGN_SYSTEM.md` section 8 make the interface square and 4 px at most for small controls. Sharp icon corners match; round joins would contradict them.
3. Lucide and the old website icons use round caps and joins. Changing caps is the cheapest visible move away from a generic look without making icons heavier or decorative.
4. Cost: square caps extend each open end by half the stroke (0.75 px at 24), so ends must be placed 0.75 px short of where the line should visibly stop. The checklist tests this.

| Item | Rule |
|---|---|
| `stroke-linecap` | `square` |
| `stroke-linejoin` | `miter`, `stroke-miterlimit` 4 so acute angles below about 29 degrees bevel instead of spiking |
| Constructed corners | Sharp (radius 0) |
| Object corners | A corner may be rounded only when the real object is rounded (a basin, a lamp shade, a sofa arm). Then use radius 2 at 24 (scaled at other sizes). No other radius |
| Curves | Arcs for door swings, sun paths and compass rings are true circular arcs, not Béziers that approximate them |
| Dots | Solid squares of 2 by 2 at 24 (not circles), for snap points, Vastu zone centres and list markers |

## 4. Optical sizes

| Size | Canvas, padding, live | Stroke | Drawing | Use |
|---|---|---|---|---|
| 16 | 16, 1, 14 | 1.25 (proposed) | Own drawing, simplified: fewer interior details | Inline with `small` and `caption` text, dense tables, menu items |
| 20 | 20, 2, 16 | 1.5 | Own drawing for the 40 most used names (proposed); others scale from 24 | Default in buttons, rows, inputs, icon buttons |
| 24 | 24, 2, 20 | 1.5 | Master drawing for every name | Navigation, app bar, tool rails |
| 32 | 32, 2, 28 | 2.0 (proposed) | Own drawing | Category tiles, room and material tiles, empty-state accents |

No icon is shown above 32 px. Larger graphics (hero art, onboarding) are images or plan drawings, not icons. The shipped sizes 16, 20 and 24 (`component.icon` tokens) stay; 32 is added for tiles. Strokes render at the stated weight at each size (the role `absoluteStrokeWidth` plays today).

## 5. Pixel snapping

1. Every horizontal and vertical straight stroke is placed so that its outer edge lands on a whole pixel at 1x. With a 1.5 px stroke this means the path centre sits on .75 or .25.
2. Every 2.0 px stroke (at 32) is centred on a whole pixel.
3. Diagonals are drawn at 45 degrees where the object allows; other angles are kept to multiples of 15 degrees.
4. Coordinates are written with at most two decimals.
5. Each icon is checked rendered at 1x, 2x and 3x on ivory and on forest before it passes.

## 6. Filled versus outline, and states

Outline is the default for every icon. A filled variant is drawn only for icons that show an on or off state:

- Navigation items when active (home, discover, studio, messages, account, notifications).
- Toggles that represent a saved choice: `save` and `saved`, `locked`, `show` and `hide` do not fill (they swap glyph).
- The selected tool in canvas and plan tool rails.

Filled variants keep the outline's silhouette and stroke so the switch does not jump.

| State | Treatment |
|---|---|
| Default | Outline, `text-secondary` |
| Hover (pointer only) | Colour moves to `text-primary` over `motion.duration.colour`; no size or weight change |
| Pressed | The container takes its pressed fill; the glyph does not move or scale |
| Selected or active | Filled variant (if drawn) in `text-primary`, plus the container's selected treatment; never colour alone |
| Focus | The ring is on the container, never on the glyph |
| Disabled | `text-disabled`; the control shows its reason line |

## 7. Colour rules

1. Icons use `currentColor` on the web and an explicit semantic colour on the phone (shipped rule).
2. Default `text-secondary`; active `text-primary`; status icons in their status text colour, always next to a label.
3. Gold-deep only for the verified mark and the `accent-mark` role on ivory; gold only on forest.
4. On photographs: `text-on-image` over the scrim, inside an on-image icon button; never a bare icon on a photo.
5. One colour per icon. Two-tone drawings are reserved for the brand marks (wordmark and symbol, delivered as SVG in G-02).
6. Meaningful icons need 3:1 against their background (non-text contrast); decorative icons beside a label need no name.

## 8. Naming

- kebab-case, meaning first, not shape: `delete`, not `trash`; `status-warning`, not `triangle-alert`.
- Prefixes: `status-*` for state glyphs, `room-*` for rooms, `cat-*` for product categories, `trade-*` for trades, `material-*` for surfaces and finishes, `furniture-*`, `shape-*`, `align-*`, `vastu-*`, `view-*` for view switches, `panel-*` for layout toggles.
- British spelling in names (`align-centre-horizontal`).
- Filled variants are not separate names; they are a prop (section 9).
- A name, once shipped, is never reused for a different meaning. Retired names stay as typed aliases for one release.

## 9. Registry API

One `Icon` component per platform, one typed name union shared by both.

```ts
// packages/icons/src/names.ts (generated)
export type IconName = 'add' | 'ai' | 'archive' | /* ... */ 'zoom-out';
export type IconSize = 16 | 20 | 24 | 32;
export type FillableIconName = 'home' | 'discover' | 'studio' | 'messages' | 'account' | 'notifications' | 'save' | 'select' /* ... */;

// packages/icons/src/web/Icon.tsx  and  packages/icons/src/native/Icon.tsx
type IconProps = {
  name: IconName;
  size?: IconSize;            // default 20
  filled?: boolean;           // allowed only when name is a FillableIconName (typed overload)
  label?: string;             // when set: role="img" + accessible name; when absent: hidden from assistive tech
  tone?: 'default' | 'active' | 'success' | 'warning' | 'danger' | 'info' | 'on-image' | 'inherit';
};
```

- `size` picks the optical drawing (16, 20, 24 or 32) when one exists, else scales the 24 master.
- Phone `Icon` renders with `react-native-svg` (already a dependency, 15.15.4).
- Lint (proposed): in the root `eslint.config.mjs`, `no-restricted-imports` bans `lucide-react` and `lucide-react-native` everywhere except `packages/icons/src/legacy/`. A second rule bans raw `<svg>` for icons in screen code; plan drawings, the compass and picture frames (the 11 web files and 7 phone files that draw with SVG today) are allowed through a named exemption list.
- Migration phase 1: the registry maps every Tatva name to its Lucide glyph from section 12 (the `legacy` folder), so all 270 importing files move to `<Icon name>` before any drawing changes. Phase 2: Tatva drawings replace the legacy glyph name by name as each passes section 10. Phase 3: when every name has a passing drawing, `lucide-react` and `lucide-react-native` are removed from both `package.json` files.

## 10. File pipeline and grid checklist

```
packages/icons/
  svg/24/<name>.svg           master drawing for every name (required)
  svg/16|20|32/<name>.svg     optical drawings where they exist
  svg/24/<name>.fill.svg      filled variant for fillable names
  icons.json                  name, category, sizes, fillable, keywords, replacesLucide[]
  svgo.config.mjs
  scripts/build.mjs           writes src/names.ts, src/web/glyphs/*.tsx, src/native/glyphs/*.tsx; --check fails on stale output
  src/web/Icon.tsx  src/native/Icon.tsx  src/legacy/
```

SVGO config (proposed): keep `viewBox`; remove width and height, comments, metadata, editor namespaces and hidden elements; convert stroke and fill colours to `currentColor`; keep `stroke-linecap`, `stroke-linejoin` and `stroke-miterlimit`; path precision 2; do not merge paths across different stroke settings; no transforms in output (`convertTransform`, then fail if any remain).

Grid checklist (automated where marked, the rest is a reviewed render sheet). An icon passes only if every line is true:

1. (auto) `viewBox` matches its size; no width, height, style, class, id or transform attributes.
2. (auto) Stroke width matches section 4 for that size; `stroke-linecap="square"`; `stroke-linejoin="miter"`; miter limit 4.
3. (auto) Outline drawings have no fill except 2 by 2 dot squares; filled variants fill only inside the outline's silhouette.
4. (auto) All geometry, including square cap ends, sits inside the canvas; everything except cap ends sits inside the live area.
5. (auto) No raster, no text elements, no clip paths or masks, at most two decimals.
6. Uses the right keyline for its shape; optical weight matches its neighbours on the review sheet.
7. Straight strokes are pixel-snapped (section 5) at 1x, checked at 1x, 2x and 3x.
8. Corners sharp unless the object is round (radius 2 at 24).
9. Reads at 16 px on ivory and at 20 px on forest; does not resemble a different Tatva icon at 16 px.
10. Filled variant (if any) keeps the silhouette; switching does not shift the glyph.
11. Name, category, keywords and replaced Lucide names are in `icons.json`.

## 11. Duplicate pairs merged

The audit found six meanings drawn with two glyphs:

| # | Glyphs in use | Merged to |
|---|---|---|
| 1 | `CheckCircle2` (phone) and `CircleCheck` (web, phone) | `status-success` |
| 2 | `AlertCircle` (phone) and `CircleAlert` (web, phone) | `status-attention` |
| 3 | `Image` (phone) and `ImageIcon` (web) | `image` |
| 4 | `MoreHorizontal` (phone) and `Ellipsis` (phone) | `more` |
| 5 | `ArrowLeft` and `ChevronLeft`, both used for back (web, phone) | `back` (chevron drawing); `arrow-left` stays for direction only |
| 6 | `Sparkles` (web, phone) and `WandSparkles` (web) | `ai` (also absorbs `Wand`) |

Further merges found while mapping (old and new Lucide names for one glyph, or near-identical glyphs for one meaning): `AlertTriangle` and `TriangleAlert`; `MinusCircle` and `CircleMinus`; `CircleHelp` and `CircleQuestionMark`; `Loader` and `LoaderCircle`; `Pencil`, `PencilLine` and `PenLine`; `Expand`, `Maximize` and `Maximize2`; `Link` and `Link2`; `Send` and `SendHorizontal`; `Scan` and `ScanLine`; `Grid2x2` and `LayoutGrid`; `ToggleLeft` and `ToggleRight`; `Users` and `UsersRound`; `UserX` and `UserRoundX`; `Upload` and `CloudUpload`; `Plus` and `CirclePlus`; `ArrowRight` and `MoveRight`.

Two meanings that look alike stay separate on purpose: `verified` (the VerifiedBadge, from `BadgeCheck`) and `protected` (file scan clean, from `ShieldCheck`); `discover` (navigation, from `Compass`) and `compass` (Vastu and plan north, new drawing).

## 12. Inventory: every Lucide name in use

198 glyph names plus the `LucideIcon` type map to **174 Tatva names**. Category counts (distinct Tatva names): navigation 44, actions 39, status 25, canvas tools 19, media 17, room and category tiles 9, plan tools 8, editing tools 6, commerce 4, materials 2, compass and Vastu 1. Rows marked "Confirm use at migration" have a meaning the audit could not fix from the name alone; G-02 checks each call site before drawing.

| # | Lucide name | Used in | Tatva name | Category | Note |
|---|---|---|---|---|---|
| 1 | `AlertCircle` | phone | `status-attention` | status | Merge: old name of CircleAlert |
| 2 | `AlertTriangle` | phone | `status-warning` | status | Merge: old name of TriangleAlert |
| 3 | `AlignCenterHorizontal` | phone | `align-centre-horizontal` | canvas tools |  |
| 4 | `AlignCenterVertical` | phone | `align-centre-vertical` | canvas tools |  |
| 5 | `AlignEndHorizontal` | phone | `align-end-horizontal` | canvas tools |  |
| 6 | `AlignEndVertical` | phone | `align-end-vertical` | canvas tools |  |
| 7 | `AlignStartHorizontal` | phone | `align-start-horizontal` | canvas tools |  |
| 8 | `AlignStartVertical` | phone | `align-start-vertical` | canvas tools |  |
| 9 | `AppWindow` | web | `app-window` | navigation |  |
| 10 | `Archive` | phone | `archive` | actions |  |
| 11 | `Armchair` | phone | `furniture-seating` | room and category tiles |  |
| 12 | `ArrowDown` | web, phone | `arrow-down` | navigation |  |
| 13 | `ArrowLeft` | web, phone | `arrow-left` | navigation | Direction only; back buttons move to `back` |
| 14 | `ArrowLeftRight` | phone | `swap` | actions | Role switch |
| 15 | `ArrowRight` | web, phone | `arrow-right` | navigation |  |
| 16 | `ArrowUp` | web, phone | `arrow-up` | navigation |  |
| 17 | `ArrowUpDown` | web | `sort` | actions |  |
| 18 | `BadgeCheck` | web, phone | `verified` | status | VerifiedBadge only |
| 19 | `Ban` | web, phone | `status-blocked` | status |  |
| 20 | `BedDouble` | web | `room-bedroom` | room and category tiles |  |
| 21 | `Bell` | phone | `notifications` | navigation |  |
| 22 | `BellOff` | phone | `notifications-off` | navigation |  |
| 23 | `Bookmark` | phone | `save` | actions |  |
| 24 | `BookmarkCheck` | phone | `saved` | actions | Filled variant of `save` |
| 25 | `Box` | web, phone | `view-3d` | plan tools |  |
| 26 | `BrickWall` | phone | `material-masonry` | materials |  |
| 27 | `BringToFront` | phone | `bring-to-front` | canvas tools |  |
| 28 | `CalendarClock` | phone | `schedule` | actions |  |
| 29 | `Camera` | phone | `camera` | media |  |
| 30 | `CameraOff` | phone | `camera-off` | media |  |
| 31 | `Captions` | phone | `captions` | media |  |
| 32 | `Check` | web, phone | `check` | actions |  |
| 33 | `CheckCircle2` | phone | `status-success` | status | Merge: old name of CircleCheck |
| 34 | `ChevronDown` | web, phone | `chevron-down` | navigation |  |
| 35 | `ChevronLeft` | web, phone | `back` | navigation | One glyph for back; also used as `chevron-left` alias |
| 36 | `ChevronRight` | web, phone | `chevron-right` | navigation |  |
| 37 | `ChevronUp` | web, phone | `chevron-up` | navigation |  |
| 38 | `Circle` | phone | `shape-ellipse` | canvas tools |  |
| 39 | `CircleAlert` | web, phone | `status-attention` | status |  |
| 40 | `CircleCheck` | web, phone | `status-success` | status |  |
| 41 | `CircleDashed` | web, phone | `status-not-started` | status |  |
| 42 | `CircleHelp` | phone | `help` | navigation | Merge: old name of CircleQuestionMark |
| 43 | `CircleMinus` | web, phone | `status-cancelled` | status |  |
| 44 | `CirclePause` | phone | `status-paused` | status |  |
| 45 | `CirclePlus` | phone | `add` | actions | Merge into `add` |
| 46 | `CircleQuestionMark` | web | `help` | navigation |  |
| 47 | `CircleSlash` | web, phone | `status-unavailable` | status |  |
| 48 | `CircleX` | web, phone | `status-error` | status |  |
| 49 | `ClipboardList` | phone | `checklist` | actions |  |
| 50 | `Clock` | web, phone | `status-pending` | status |  |
| 51 | `CloudUpload` | web | `upload` | actions | Merge with Upload |
| 52 | `Columns3` | web | `view-columns` | navigation |  |
| 53 | `Compass` | web, phone | `discover` | navigation | Split by use: Vastu and plan north use `compass` |
| 54 | `Copy` | web, phone | `duplicate` | actions |  |
| 55 | `Crop` | phone | `crop` | editing tools |  |
| 56 | `DoorOpen` | web, phone | `door` | plan tools |  |
| 57 | `Download` | web | `download` | actions |  |
| 58 | `DraftingCompass` | phone | `drafting` | plan tools |  |
| 59 | `Ellipsis` | phone | `more` | actions |  |
| 60 | `EllipsisVertical` | phone | `more-vertical` | actions |  |
| 61 | `Eraser` | phone | `eraser` | editing tools |  |
| 62 | `Expand` | web | `fullscreen` | navigation | Merge with Maximize, Maximize2 |
| 63 | `ExternalLink` | web, phone | `external-link` | navigation |  |
| 64 | `Eye` | web, phone | `show` | actions |  |
| 65 | `EyeOff` | web, phone | `hide` | actions |  |
| 66 | `FileArchive` | web | `file-archive` | media |  |
| 67 | `FilePen` | phone | `file-edit` | media |  |
| 68 | `FileStack` | web | `drawing-set` | plan tools | Drawing sheets |
| 69 | `FileText` | web, phone | `document` | media |  |
| 70 | `FileUp` | web | `file-upload` | media |  |
| 71 | `FileX` | web, phone | `file-missing` | media |  |
| 72 | `Flag` | web, phone | `report` | actions |  |
| 73 | `FolderOpen` | web | `project` | navigation |  |
| 74 | `Footprints` | web | `circulation` | plan tools |  |
| 75 | `Gauge` | web, phone | `score` | plan tools | Spatial index score |
| 76 | `Grid2x2` | phone | `view-grid` | navigation | Merge with LayoutGrid |
| 77 | `Hammer` | phone | `trade-carpentry` | room and category tiles |  |
| 78 | `Hand` | web | `hand` | canvas tools | Pan tool |
| 79 | `HardDrive` | web | `storage` | navigation | Console |
| 80 | `HardHat` | phone | `trade-contractor` | room and category tiles |  |
| 81 | `History` | phone | `history` | actions | Versions |
| 82 | `House` | web, phone | `home` | navigation |  |
| 83 | `HouseWifi` | phone | `cat-smart-home` | room and category tiles |  |
| 84 | `IdCard` | phone | `id-document` | status | Verification |
| 85 | `Image` | phone | `image` | media | Merge with ImageIcon |
| 86 | `ImageDown` | phone | `image-download` | media |  |
| 87 | `ImageIcon` | web | `image` | media |  |
| 88 | `ImageOff` | web, phone | `image-missing` | media |  |
| 89 | `ImagePlus` | phone | `image-add` | media |  |
| 90 | `ImageUp` | web | `image-upload` | media |  |
| 91 | `Images` | web, phone | `gallery` | media |  |
| 92 | `Inbox` | web | `inbox` | navigation |  |
| 93 | `Info` | web, phone | `info` | status |  |
| 94 | `Keyboard` | web | `shortcuts` | actions |  |
| 95 | `LampCeiling` | phone | `cat-lighting` | room and category tiles |  |
| 96 | `Layers` | phone | `layers` | canvas tools |  |
| 97 | `LayoutDashboard` | phone | `dashboard` | navigation |  |
| 98 | `LayoutGrid` | web | `view-grid` | navigation |  |
| 99 | `LayoutPanelLeft` | phone | `layout-sidebar` | navigation |  |
| 100 | `Library` | web | `library` | navigation |  |
| 101 | `LifeBuoy` | phone | `support` | navigation |  |
| 102 | `Lightbulb` | web | `suggestion` | actions |  |
| 103 | `Link` | phone | `link` | actions | Merge with Link2 |
| 104 | `Link2` | web | `link` | actions |  |
| 105 | `Link2Off` | phone | `unlink` | actions |  |
| 106 | `List` | web, phone | `view-list` | navigation |  |
| 107 | `ListPlus` | phone | `add-to-list` | actions |  |
| 108 | `Loader` | phone | `loading` | status | Merge with LoaderCircle |
| 109 | `LoaderCircle` | web, phone | `loading` | status |  |
| 110 | `Lock` | web, phone | `locked` | status |  |
| 111 | `LockOpen` | web | `unlocked` | status |  |
| 112 | `LogIn` | phone | `sign-in` | navigation |  |
| 113 | `LogOut` | web, phone | `sign-out` | navigation |  |
| 114 | `LucideIcon` | web, phone | `(type) IconName` | navigation | Not a glyph: the prop type becomes `IconName` |
| 115 | `MapPin` | web, phone | `location` | navigation |  |
| 116 | `Maximize` | web | `fullscreen` | navigation |  |
| 117 | `Maximize2` | web | `fullscreen` | navigation |  |
| 118 | `Menu` | web | `menu` | navigation |  |
| 119 | `MessageCircle` | web, phone | `messages` | navigation |  |
| 120 | `MessageCircleX` | phone | `conversation-closed` | status |  |
| 121 | `MessageSquareText` | phone | `comment` | actions | Canvas and review comments |
| 122 | `MessagesSquare` | phone | `conversations` | navigation |  |
| 123 | `Minus` | web, phone | `minus` | actions |  |
| 124 | `MinusCircle` | web | `status-cancelled` | status | Merge: old name of CircleMinus |
| 125 | `MoreHorizontal` | phone | `more` | actions | Merge: old name of Ellipsis |
| 126 | `MousePointer2` | web | `select` | canvas tools |  |
| 127 | `MoveHorizontal` | web | `resize-horizontal` | editing tools |  |
| 128 | `MoveRight` | phone | `arrow-right` | navigation | Merge into `arrow-right` |
| 129 | `OctagonAlert` | web | `status-critical` | status |  |
| 130 | `PackageSearch` | web, phone | `product-search` | commerce |  |
| 131 | `PaintRoller` | phone | `trade-painting` | room and category tiles |  |
| 132 | `Palette` | web, phone | `palette` | materials |  |
| 133 | `PanelLeft` | web | `panel-left` | navigation |  |
| 134 | `PanelRight` | web | `panel-right` | navigation |  |
| 135 | `PanelRightClose` | web | `panel-right-close` | navigation |  |
| 136 | `PanelRightOpen` | web | `panel-right-open` | navigation |  |
| 137 | `PanelTop` | phone | `panel-top` | navigation |  |
| 138 | `Pause` | phone | `pause` | media |  |
| 139 | `PenLine` | web | `edit` | editing tools | Merge with Pencil, PencilLine |
| 140 | `Pencil` | web, phone | `edit` | editing tools |  |
| 141 | `PencilLine` | web | `edit` | editing tools |  |
| 142 | `PencilRuler` | phone | `studio` | navigation | Design Studio entry |
| 143 | `Phone` | phone | `phone` | actions |  |
| 144 | `Plus` | web, phone | `add` | actions |  |
| 145 | `Presentation` | phone | `present` | media |  |
| 146 | `Printer` | web | `print` | actions |  |
| 147 | `Receipt` | web | `estimate` | commerce | BOQ and estimates |
| 148 | `RectangleHorizontal` | phone | `shape-rectangle` | canvas tools |  |
| 149 | `Redo2` | web, phone | `redo` | actions |  |
| 150 | `RefreshCw` | web, phone | `refresh` | actions | Also retry |
| 151 | `RotateCcw` | web | `rotate-left` | editing tools |  |
| 152 | `RotateCw` | web, phone | `rotate-right` | editing tools |  |
| 153 | `Ruler` | web, phone | `measure` | plan tools |  |
| 154 | `Scan` | phone | `scan` | media | Merge with ScanLine |
| 155 | `ScanLine` | web | `scan` | media |  |
| 156 | `Search` | web, phone | `search` | navigation |  |
| 157 | `SearchX` | phone | `search-empty` | status |  |
| 158 | `Send` | phone | `send` | actions | Merge with SendHorizontal |
| 159 | `SendHorizontal` | phone | `send` | actions |  |
| 160 | `SendToBack` | phone | `send-to-back` | canvas tools |  |
| 161 | `Server` | phone | `server` | navigation | Console |
| 162 | `Settings` | phone | `settings` | navigation |  |
| 163 | `Shapes` | phone | `shape` | canvas tools | Shape tool group |
| 164 | `Share2` | phone | `share` | actions |  |
| 165 | `Shield` | phone | `safety` | status |  |
| 166 | `ShieldAlert` | web, phone | `status-scan-blocked` | status |  |
| 167 | `ShieldCheck` | web, phone | `protected` | status | Scan clean; not the verified badge |
| 168 | `ShoppingBag` | phone | `shop` | commerce |  |
| 169 | `SlidersHorizontal` | web, phone | `filters` | actions |  |
| 170 | `Smartphone` | phone | `device` | navigation |  |
| 171 | `Sofa` | web, phone | `room-living` | room and category tiles |  |
| 172 | `Sparkles` | web, phone | `ai` | actions |  |
| 173 | `Square` | web | `shape-square` | canvas tools |  |
| 174 | `SquareDot` | web | `snap-point` | plan tools | Confirm use at migration |
| 175 | `StickyNote` | web, phone | `sticky` | canvas tools |  |
| 176 | `Store` | web | `supplier` | commerce |  |
| 177 | `Sun` | web, phone | `sun` | compass and Vastu | Daylight and solar |
| 178 | `TextCursorInput` | phone | `field` | actions |  |
| 179 | `ToggleLeft` | phone | `toggle` | actions | Merge with ToggleRight |
| 180 | `ToggleRight` | web | `toggle` | actions |  |
| 181 | `Trash2` | web, phone | `delete` | actions |  |
| 182 | `TriangleAlert` | web, phone | `status-warning` | status |  |
| 183 | `Type` | phone | `text` | canvas tools | Text tool |
| 184 | `Undo2` | web, phone | `undo` | actions |  |
| 185 | `Upload` | phone | `upload` | actions |  |
| 186 | `UserRound` | phone | `account` | navigation |  |
| 187 | `UserRoundX` | phone | `account-removed` | status | Merge with UserX |
| 188 | `UserX` | phone | `account-removed` | status |  |
| 189 | `Users` | web, phone | `people` | navigation | Merge with UsersRound |
| 190 | `UsersRound` | phone | `people` | navigation |  |
| 191 | `Wand` | phone | `ai` | actions | Merge into `ai` |
| 192 | `WandSparkles` | web | `ai` | actions | Merge: second glyph for AI |
| 193 | `Wifi` | phone | `online` | status |  |
| 194 | `WifiOff` | web, phone | `offline` | status |  |
| 195 | `Wrench` | web, phone | `trade-repair` | room and category tiles | Confirm use at migration |
| 196 | `X` | web, phone | `close` | actions |  |
| 197 | `Zap` | phone | `quick-action` | actions | Confirm use at migration |
| 198 | `ZoomIn` | web | `zoom-in` | canvas tools |  |
| 199 | `ZoomOut` | web | `zoom-out` | canvas tools |  |

## 13. New interior-specific icons to draw

These have no current glyph, or the current one is a generic stand-in. All 24 masters plus the 32 tile drawings where marked.

| Category | New Tatva names |
|---|---|
| Canvas tools | `frame`, `mask-brush`, `connector`, `group`, `lock-layer`, `image-generate`, `variation` (existing `select`, `hand`, `sticky`, `shape`, `text`, `crop`, `eraser`, `layers` are redrawn in this style) |
| Plan tools | `wall`, `door` (redraw with a true swing arc), `window`, `opening`, `stair`, `column`, `measure` (redraw), `dimension`, `level`, `room-boundary`, `furniture-place`, `section-cut`, `elevation-view`, `plan-view`, `view-3d` (redraw) |
| Compass and Vastu | `compass`, `north-arrow`, `sun-path`, `vastu-grid` (3 by 3 mandala), `vastu-centre` (brahmasthan), `direction-north`, `direction-east`, `direction-south`, `direction-west` and the four intermediate directions, `vastu-entrance` |
| Media and motion | `render`, `video`, `camera-path`, `walkthrough`, `before-after`, `day-night`, `pan-zoom`, `play`, `export-video` |
| Room tiles (32) | `room-living`, `room-bedroom`, `room-master-bedroom`, `room-kids`, `room-guest`, `room-kitchen`, `room-dining`, `room-bathroom`, `room-powder`, `room-pooja`, `room-study`, `room-foyer`, `room-balcony`, `room-terrace`, `room-utility`, `room-wardrobe`, `room-home-office` |
| Surface tiles (32) | `surface-wall`, `surface-floor`, `surface-ceiling`, `surface-countertop`, `surface-backsplash`, `surface-door`, `surface-window`, `surface-cabinet`, `surface-wardrobe-shutter`, `surface-facade` |
| Material tiles (32) | `material-wood`, `material-veneer`, `material-laminate`, `material-stone`, `material-marble`, `material-granite`, `material-tile`, `material-paint`, `material-wallpaper`, `material-fabric`, `material-metal`, `material-glass`, `material-concrete`, `material-masonry` (redraw) |
| Category tiles (32) | `cat-furniture`, `cat-lighting` (redraw), `cat-decor`, `cat-kitchen-fittings`, `cat-bath-fittings`, `cat-flooring`, `cat-soft-furnishing`, `cat-appliances`, `cat-smart-home` (redraw), `cat-storage` |
| Brand | Wordmark and symbol as SVG (today PNG only, 687 by 180) |

06 section 11 proposed typographic trade monograms for the 16 trade tiles (shipped on the phone as `discovery/TradeMarks.tsx`). G-02 keeps monograms for trades and uses drawn tiles for rooms, surfaces, materials and categories; the founder can choose monograms everywhere instead.
