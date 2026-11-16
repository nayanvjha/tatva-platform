# Plan rules catalogue

Generated from `PLAN_RULE_CATALOGUE` in `packages/design/src/plan/rule-catalogue.ts` (DS-046, D-DS-270; DS-052 water and air rules added after its merge), rules version `plan-rules-2026.11-v1`. It is the single source of citations for "Why?" answers: an explanation cites only these ids, and the source shown beside it is the one here (for site screening, the rule row named on the finding the server recomputed). Sources are imported from the engine tables (`rules.ts`, `india`, `stairs.ts`), never retyped; a test holds them equal.

Verified means the source string records a check in its primary source (regulation basis only). Geometry checks have no source. Vastu items are preferences, not rules. Regulation items are flagged for professional review, never certified; nothing here is structural, legal or approval advice.

Regenerate after a rule change: `node -e "console.log(require('./packages/design/dist/index.js').planRuleCatalogueTable())"` after building `@tatva/design`.

| Id | Title | Kind | Basis | Source | Verified |
|---|---|---|---|---|---|
| PL-GEO-01 | Room closed by walls | check | geometric | None | No |
| PL-GEO-02 | Walls on top of each other | check | geometric | None | No |
| PL-GEO-03 | Openings fit their wall | check | geometric | None | No |
| PL-GEO-04 | Rooms reachable from the entrance | check | geometric | None | No |
| PL-GEO-05 | Inside the plot | check | geometric | None | No |
| PL-GEO-06 | Corner drawn cleanly | check | geometric | None | No |
| PL-COL-01 | Column over an opening | check | geometric | None | No |
| RM-01 | Habitable room minimum size | check | regulation | TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE/research/06 RM-01: Haryana Building Code 2017 7.4(1) and 7.4(2), verified | Yes |
| RM-02 | Kitchen minimum size | check | regulation | TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE/research/06 RM-02: Haryana Building Code 2017 7.4(1), verified | Yes |
| RM-04 | Bathroom minimum size | check | regulation | TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE/research/06 RM-04: Haryana Building Code 2017 7.4(1), verified | Yes |
| PL-DOOR-01 | Door clear width | check | regulation | Haryana Building Code 2017 via TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE/01 (verified) | Yes |
| PL-WIN-01 | Window area for daylight | check | regulation | Haryana Building Code 2017, 1/8 of floor area, via TATVA-DOCS/27/01 (verified) | Yes |
| PL-MEAS-01 | Lengths still estimated | check | geometric | None | No |
| PL-VASTU-01 | Vastu preference: Kitchen in the south-east part of the home | check | preference | Popular Vastu practice: a preference, not a building rule (29-KB _CONVENTIONS rule 6) | No |
| PL-VASTU-02 | Vastu preference: Master bedroom in the south-west part of the home | check | preference | Popular Vastu practice: a preference, not a building rule (29-KB _CONVENTIONS rule 6) | No |
| PL-VASTU-03 | Vastu preference: Pooja room in the north-east part of the home | check | preference | Popular Vastu practice: a preference, not a building rule (29-KB _CONVENTIONS rule 6) | No |
| VR-ROOM-05 | Vastu preference: Kitchen in the south-east | check | preference | Popular Vastu practice: a preference, not a building rule (29-KB _CONVENTIONS rule 6) | No |
| VR-ROOM-02 | Vastu preference: Master bedroom in the south-west | check | preference | Popular Vastu practice: a preference, not a building rule (29-KB _CONVENTIONS rule 6) | No |
| VR-ROOM-07 | Vastu preference: Pooja room in the north-east | check | preference | Popular Vastu practice: a preference, not a building rule (29-KB _CONVENTIONS rule 6) | No |
| PL-NORTH-01 | North arrow and facing disagree | check | geometric | None | No |
| PL-STAIR-01 | Stair riser height | check | regulation | Model Building Bye-Laws 2016 (TCPO, Ministry of Housing and Urban Affairs; national advisory model, not your city's bye-law), clause 4.17.4.1, p.57; https://www.mohua.gov.in/static/uploads/2026/07/0e33558a9326c8a89f945cae00cc3647.pdf; read 8 November 2026 (DS-017 row NAT-IN-MBBL16-STAIR-RISER-01) | Yes |
| PL-STAIR-02 | Stair going | check | regulation | Model Building Bye-Laws 2016 (TCPO, Ministry of Housing and Urban Affairs; national advisory model, not your city's bye-law), clause 4.17.3, p.57; https://www.mohua.gov.in/static/uploads/2026/07/0e33558a9326c8a89f945cae00cc3647.pdf; read 8 November 2026 (DS-017 row NAT-IN-MBBL16-STAIR-TREAD-01) | Yes |
| PL-STAIR-03 | Stair width | check | regulation | Model Building Bye-Laws 2016 (TCPO, Ministry of Housing and Urban Affairs; national advisory model, not your city's bye-law), clause 4.17.2 item A, p.57; https://www.mohua.gov.in/static/uploads/2026/07/0e33558a9326c8a89f945cae00cc3647.pdf; read 8 November 2026 (DS-017 row NAT-IN-MBBL16-STAIR-WIDTH-01) | Yes |
| PL-STAIR-04 | Stair landing depth | check | assumption | Tatva assumption, not a code value: a landing at least as deep as the stair is wide. No landing depth for dwellings was found in the Model Building Bye-Laws 2016 (DS-017, read 8 November 2026) | No |
| PL-STAIR-05 | Steps in one flight | check | regulation | Model Building Bye-Laws 2016 (TCPO, Ministry of Housing and Urban Affairs; national advisory model, not your city's bye-law), clause 4.17.4.1, p.57; https://www.mohua.gov.in/static/uploads/2026/07/0e33558a9326c8a89f945cae00cc3647.pdf; read 8 November 2026 (DS-017 row NAT-IN-MBBL16-STAIR-RISERS-01) | Yes |
| PL-STAIR-06 | Stair ends inside rooms | check | geometric | None | No |
| PL-STAIR-07 | Spiral stair not checked | check | geometric | None | No |
| PL-VOID-01 | Opening above a stair | check | geometric | None | No |
| PL-VOID-02 | Floor opening across room walls | check | geometric | None | No |
| PL-VOID-03 | Floor opening outside the home | check | geometric | None | No |
| PL-LVL-01 | Floors stack without a gap | check | geometric | None | No |
| PL-SITE-01 | Inside the setback line | check | guideline | The site rule row named on the finding | No |
| PL-SITE-02 | Ground coverage | check | guideline | The site rule row named on the finding | No |
| PL-SITE-03 | Floor area ratio (FAR) | check | guideline | The site rule row named on the finding | No |
| PL-SITE-04 | Height and number of floors | check | guideline | The site rule row named on the finding | No |
| PL-SITE-05 | Road side not set | check | geometric | None | No |
| PL-SITE-06 | Site rule list out of date | check | guideline | None | No |
| PL-WET-01 | Wet room not grouped with another | check | assumption | Tatva assumption: one passage (1,050 mm) plus two internal walls (2 x 115 mm) and a margin: wet rooms one passage apart count as grouped; D-DS-281 | No |
| PL-WET-02 | Walls shared by wet rooms (likely service walls) | check | geometric | None | No |
| PL-WET-03 | Wet room over a room on the floor below | check | regulation | The site rule row named on the finding | No |
| PL-KIT-01 | Kitchen work triangle | check | guideline | Kitchen Planning Guidelines with Access Standards, Code references IRC 2015 and ICC A117.1-2009; PDF dated 28 Apr 2022, Guideline 3 | No |
| PL-KIT-02 | Kitchen counter run | check | assumption | Tatva assumption: a working least usable counter for a sink, a hob and a preparation area (NKBA Guideline 25 asks 4,013 mm in all, sized for United States kitchens); D-DS-283 | No |
| PL-VENT-01 | Bathroom outside air and opening size | check | regulation | Haryana Building Code 2017, 2017, consolidation to 25.05.2023, 7.4(4)(i)(a) and (ii), with 7.11(6); size: Haryana Building Code 2017, 2017, consolidation to 25.05.2023, 7.4(1), combined bath and WC, opening on an outside wall (the one that applies is named on the finding) | Yes |
| PL-VENT-02 | Kitchen outside air | check | regulation | Haryana Building Code 2017, 2017, consolidation to 25.05.2023, 7.4(3)(iv) with 7.4(2)(iii) | Yes |
| PL-FURN-01 | Two pieces overlap | check | geometric | None | No |
| PL-FURN-02 | A piece goes through a wall | check | geometric | None | No |
| PL-FURN-03 | A piece blocks a door | check | geometric | None | No |
| PL-FURN-04 | Not enough walking space | check | assumption | TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE/research/06 BED-01: 600 proposed, 750 preferred; Neufert and Panero not yet read (unverified); TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE/research/06 BED-02: 600 proposed (unverified); TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE/research/06 WRD-01: about 900 from the carcass face, leaf swing included (unverified); TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE/research/06 WRD-02: drawer extension plus 450 standing zone (unverified); extension taken as the carcass depth; TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE/research/06 WRD-03: 600 proposed (unverified); TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE/research/06 LIV-01: 400 to 450 proposed (unverified); TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE/04 §6.3 and §6.5: H5 path width, example parameter 750 (the one that applies is named on the finding) | No |
| PL-GEN-ROOMS | Generated room sizes | generator | assumption | Tatva assumption (spec 03 §10), not a code value | No |
| PL-GEN-SCORE | Layout score | generator | assumption | Tatva assumption (D-DS-157): generator v2 score weights and bands, not a code value | No |
| PL-GEN-STAIR | Floors joined by a stair | generator | geometric | None | No |
| PL-GEN-ADJ | Rooms that must touch | generator | assumption | None | No |

## Plain words in Simple mode (BF-120)

Simple mode shows each finding as a card in homeowner words (`checksView` in `packages/design/src/plan/checks-view.ts`). The plain title (at most 60 characters) and the next step come from `PLAIN_RULE_WORDS`; the "Why it matters" line is the catalogue's own, except where it uses an engine word (`PLAIN_WHY`). Rule ids show in Advanced only. Errors are "Important issue", warnings "Needs attention"; an info finding is "Needs attention" when its id is in `INFO_ACT_ON`, else a note under "Looks good" (D-BF-1200, D-BF-1201). Every check screen says "This is a screening check, not a building approval."

Regenerate: `node -e "console.log(require('./packages/design/dist/index.js').plainRuleWordsTable())"` after building `@tatva/design`.

| Id | Plain title | Next step | When raised as info |
|---|---|---|---|
| PL-GEO-01 | A room is not fully closed by walls | Close the walls around this room in Advanced editing. |  |
| PL-GEO-02 | Two walls are drawn on top of each other | Remove one of the two walls in Advanced editing. |  |
| PL-GEO-03 | A door or window does not fit its wall | Make the door or window narrower, or move it along the wall. |  |
| PL-GEO-04 | A room cannot be reached from the main door | Add a door so this room can be reached from the rest of the home. |  |
| PL-GEO-05 | Part of the house is outside the plot | Move or shorten the walls so the house sits inside the plot. |  |
| PL-GEO-06 | A corner is drawn in a simpler way | Nothing to do. Sizes close to this corner may be slightly off. | Note |
| PL-COL-01 | A column sits over a door or window | Move the column, or the door or window, so they do not overlap. |  |
| RM-01 | A living room or bedroom is smaller than the minimum | Make the room larger, or ask your architect to look at it. |  |
| RM-02 | The kitchen is smaller than the minimum | Make the kitchen larger, or ask your architect to look at it. |  |
| RM-04 | A bathroom is smaller than the minimum | Make the bathroom larger, or ask your architect to look at it. |  |
| PL-DOOR-01 | A door is narrower than the minimum | Make the door wider. |  |
| PL-WIN-01 | A room has too little window for daylight | Add a window, or make the windows in this room larger. |  |
| PL-MEAS-01 | Some wall lengths are guesses and need checking | Measure these walls and type their lengths in Advanced editing. | Needs attention |
| PL-VASTU-01 | Kitchen is not in the south-east (Vastu preference) | If this matters to you, look at another design or move the room. It is a preference, not a building rule. | Note |
| PL-VASTU-02 | Master bedroom is not in the south-west (Vastu preference) | If this matters to you, look at another design or move the room. It is a preference, not a building rule. | Note |
| PL-VASTU-03 | Pooja room is not in the north-east (Vastu preference) | If this matters to you, look at another design or move the room. It is a preference, not a building rule. | Note |
| VR-ROOM-05 | Kitchen is not in the south-east (Vastu preference) | If this matters to you, look at another design or move the room. It is a preference, not a building rule. | Note |
| VR-ROOM-02 | Master bedroom is not in the south-west (Vastu preference) | If this matters to you, look at another design or move the room. It is a preference, not a building rule. | Note |
| VR-ROOM-07 | Pooja room is not in the north-east (Vastu preference) | If this matters to you, look at another design or move the room. It is a preference, not a building rule. | Note |
| PL-NORTH-01 | Where north is does not match the way the front faces | Check which way the front of the house faces, and where north is. | Needs attention |
| PL-STAIR-01 | A stair step is taller than the limit | Give the stair more steps, so each step is lower. |  |
| PL-STAIR-02 | A stair step is not deep enough | Make the stair longer, so each step is deeper. |  |
| PL-STAIR-03 | A stair is narrower than the minimum | Make the stair wider. |  |
| PL-STAIR-04 | A stair landing is not deep enough | Make the landing at least as deep as the stair is wide. |  |
| PL-STAIR-05 | A stair has too many steps without a landing | Add a landing partway up the stair. |  |
| PL-STAIR-06 | A stair does not start and end inside rooms | Move the stair so both of its ends sit inside rooms. |  |
| PL-STAIR-07 | A spiral stair is not checked | Ask your architect to look at the spiral stair. | Needs attention |
| PL-VOID-01 | The floor above has no opening for the stair | Add an opening in the floor above the stair, at least as large as the stair. |  |
| PL-VOID-02 | A floor opening crosses a room's walls | Move the floor opening or the wall, so the opening sits inside one room. |  |
| PL-VOID-03 | A floor opening is outside the home | Move the floor opening inside the outer walls, or remove it. |  |
| PL-LVL-01 | The floors do not stack neatly | Check the floor heights in Advanced editing. |  |
| PL-SITE-01 | The house reaches into the open space at the plot edges | Move the walls in from the plot edges. Ask your architect or the local authority to confirm. | Needs attention |
| PL-SITE-02 | The house may cover too much of the plot | Make the ground floor smaller. Ask your architect or the local authority to confirm. | Needs attention |
| PL-SITE-03 | The total built area may be more than the limit | Make the floors smaller, or have fewer floors. Ask your architect or the local authority to confirm. | Needs attention |
| PL-SITE-04 | The house may be too tall or have too many floors | Have fewer floors, or lower the floor heights. Ask your architect or the local authority to confirm. | Needs attention |
| PL-SITE-05 | The road side of the plot is not set | Set which side of the plot faces the road. Ask your architect or the local authority to confirm. | Needs attention |
| PL-SITE-06 | The plot's rules came from an older list | Nothing to change now. Ask your architect or the local authority to confirm. | Note |
| PL-WET-01 | A bathroom or kitchen is far from the other wet rooms | If you can, place it next to another bathroom, kitchen or utility. A plumber designs the pipes. |  |
| PL-WET-02 | Two wet rooms share a wall, likely for pipes | Nothing to change. Show your plumber which walls these are. | Note |
| PL-WET-03 | A bathroom or kitchen sits above another room | Ask your plumber or architect how water will be kept from the room below. | Note |
| PL-KIT-01 | The kitchen work triangle does not fit well | Try another place for the sink, hob or fridge, or another kitchen shape. |  |
| PL-KIT-02 | The kitchen counter may be too short | Make the kitchen longer along one wall. |  |
| PL-VENT-01 | The bathroom has no window or exhaust fan | Add an exhaust fan, or move the bathroom to an outside wall. |  |
| PL-VENT-02 | The kitchen has no window to the outside | Move the kitchen to an outside wall and give it a window. |  |
| PL-FURN-01 | Two pieces overlap | Move or turn one of the pieces so they do not overlap. |  |
| PL-FURN-02 | A piece goes through a wall | Move the piece fully inside its room. |  |
| PL-FURN-03 | A piece blocks a door | Move the piece out of the way of the door. |  |
| PL-FURN-04 | Not enough walking space | Move the piece, or choose a smaller one, to leave more space around it. |  |
| PL-GEN-ROOMS | Room sizes started from Tatva's room table | Nothing to do. Change any room size you like. |  |
| PL-GEN-SCORE | How Tatva ranked this design | Nothing to do. |  |
| PL-GEN-STAIR | The floors are not joined by a stair | Add a stair between the floors. |  |
| PL-GEN-ADJ | Rooms that should touch do not | Move the rooms so they touch, for example a bedroom and its bathroom. |  |

## Gurugram site rule rows (BF-197)

Rule set `in-hr-gurugram-hbc-2017`, "Haryana Building Code 2017 (Gurugram)", in `packages/design/src/plan/site-rules/gurugram-hbc-2017.ts`. SD-03 option A (decided 16 Nov 2026). Source: Haryana Building Code 2017, consolidated with amendments up to 13.08.2026, Town and Country Planning Department, Haryana, https://tcpharyana.gov.in/Haryana%20Building%20Code/hbc2017_upto_13082026.pdf, read 16 Nov 2026, re-read due 16 Feb 2027 (quarterly, an estimate). The code applies to the entire State (Code 1.1(2)). All 24 rows are `VERIFIED` and statutory. They cover residential plots in areas other than core areas (Code 6.3(3)(i)(a)); the zoning plan or architectural control sheet of the sector prevails (Note II). The checks stay screening for professional review, never an approval. Typed "Gurugram" or "Gurgaon" picks this set (exact alias match only).

| Plot area | Ground coverage | FAR | Height | Clause |
|---|---|---|---|---|
| Up to 100 m² | 75% | 165% (1.65) | 16.5 m | 6.3(3)(i)(a) table row 1, p.39 |
| Above 100 to 250 m² | 75% | 145% (1.45) | 16.5 m | row 2, p.39 |
| Above 250 to 350 m² | 66% | 130% (1.30) | 16.5 m | row 3, p.39 |
| Above 350 to 500 m² | 66% | 120% (1.20) | 16.5 m | row 4, p.39 |
| Above 500 to 1000 m² | 66% | 100% (1.00) | 16.5 m | row 5, p.39 |

Height 16.5 m is the table's value (ground plus three floors, or stilt plus four); Code 5.1(2) Note (p.34, inserted 25.07.2024) reads 15 m for residential plots outside core areas as 16.5 m.

| Plot area | Front setback | Rear setback | Clause |
|---|---|---|---|
| Up to 75 m² | 1.0 m | 1.5 m | 6.3(3)(i)(a) Note VII row 1, p.40 |
| Above 75 up to 150 m² | 1.5 m | 2.0 m | row 2, p.40 |
| Above 150 up to 250 m² | 2.0 m | 2.0 m | row 3, p.40 |
| Above 250 m² | 3.0 m | 3.0 m | row 4, p.40 |

Also carried, not checked by the plot screening: at most four dwelling units per plot, one per floor (Note II, substituted 13.08.2026, p.40).

Not encoded: side setbacks (the table has none, so the side edges are not checked and the checks say so); a floor count (the table's "G+3" or "S+4" depends on a stilt, which plans do not model); core area rows (Code 6.3(2), Tatva cannot tell a core area plot); stilt and basement (no row parameter; stilts for parking are permitted for plots of all sizes, Note V, and one basement level, table column); purchasable FAR (draft of 02.11.2026, not in force). Room sizes stay the state rows above (Code 7.4), which apply in Gurugram. Details and every source: `TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-197.md`.
