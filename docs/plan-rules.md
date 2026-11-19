# Plan rules catalogue

Generated from `PLAN_RULE_CATALOGUE` in `packages/design/src/plan/rule-catalogue.ts` (DS-046, D-DS-270; DS-052 water and air rules added after its merge), rules version `plan-rules-2026.11-v2`. It is the single source of citations for "Why?" answers: an explanation cites only these ids, and the source shown beside it is the one here (for site screening, the rule row named on the finding the server recomputed). Sources are imported from the engine tables (`rules.ts`, `india`, `stairs.ts`), never retyped; a test holds them equal.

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
| VR-ROOM-05 | Vastu preference: Kitchen in the south-east or north-west | check | preference | Popular Vastu practice: a preference, not a building rule (29-KB _CONVENTIONS rule 6) | No |
| VR-ROOM-02 | Vastu preference: Master bedroom in the south-west | check | preference | Popular Vastu practice: a preference, not a building rule (29-KB _CONVENTIONS rule 6) | No |
| VR-ROOM-07 | Vastu preference: Pooja room in the north-east | check | preference | Popular Vastu practice: a preference, not a building rule (29-KB _CONVENTIONS rule 6) | No |
| VR-ENT-01 | Vastu preference: Main door in the north, north-east or east | check | preference | Popular Vastu practice: a preference, not a building rule (29-KB _CONVENTIONS rule 6) | No |
| VR-ENT-04 | Vastu preference: Main door away from the south-west | check | preference | Popular Vastu practice: a preference, not a building rule (29-KB _CONVENTIONS rule 6) | No |
| VR-ROOM-01 | Vastu preference: Living room in the north, north-east, east or north-west | check | preference | Popular Vastu practice: a preference, not a building rule (29-KB _CONVENTIONS rule 6) | No |
| VR-ROOM-06 | Vastu preference: Kitchen away from the north-east and south-west | check | preference | Popular Vastu practice: a preference, not a building rule (29-KB _CONVENTIONS rule 6) | No |
| VR-ROOM-11 | Vastu preference: Toilets and bathrooms in the north-west or west | check | preference | Popular Vastu practice: a preference, not a building rule (29-KB _CONVENTIONS rule 6) | No |
| VR-ROOM-15 | Vastu preference: Bedrooms away from the south-east | check | preference | Popular Vastu practice: a preference, not a building rule (29-KB _CONVENTIONS rule 6) | No |
| VR-STAIR-02 | Vastu preference: No staircase in the north-east | check | preference | Popular Vastu practice: a preference, not a building rule (29-KB _CONVENTIONS rule 6) | No |
| VR-OPEN-02 | Vastu preference: Balcony on the north or east | check | preference | Popular Vastu practice: a preference, not a building rule (29-KB _CONVENTIONS rule 6) | No |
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
| PL-CIRC-01 | Passage narrower than the walking width | check | assumption | Tatva assumption, REVIEW: passage clear width (india.ts PASSAGE_MM, from the 27/01 H5 path example of 750 mm plus walls) | No |
| PL-ACC-01 | Door narrower than a step-free door | check | assumption | Tatva assumption, REVIEW: 900 mm clear door width; to be checked against the Harmonised Guidelines and Standards for Universal Accessibility in India 2021 (Ministry of Housing and Urban Affairs), candidate source not yet read by Tatva | No |
| PL-ACC-02 | No clear turning circle | check | assumption | Tatva assumption, REVIEW: 1,500 mm turning circle for a wheelchair; to be checked against the Harmonised Guidelines and Standards for Universal Accessibility in India 2021 (Ministry of Housing and Urban Affairs), candidate source not yet read by Tatva | No |
| PL-CHECK-ERR | A check could not run | check | geometric | None | No |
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
| VR-ENT-01 | Main door is not north, east or north-east (Vastu) | If this matters to you, look at another design or move the room. It is a preference, not a building rule. | Note |
| VR-ENT-04 | Main door is in the south-west (Vastu preference) | If this matters to you, look at another design or move the room. It is a preference, not a building rule. | Note |
| VR-ROOM-01 | Living room is not where guides place it (Vastu preference) | If this matters to you, look at another design or move the room. It is a preference, not a building rule. | Note |
| VR-ROOM-06 | Kitchen is in the north-east or south-west (Vastu) | If this matters to you, look at another design or move the room. It is a preference, not a building rule. | Note |
| VR-ROOM-11 | Bathroom is not where guides place it (Vastu preference) | If this matters to you, look at another design or move the room. It is a preference, not a building rule. | Note |
| VR-ROOM-15 | A bedroom is in the south-east (Vastu preference) | If this matters to you, look at another design or move the room. It is a preference, not a building rule. | Note |
| VR-STAIR-02 | Staircase is in the north-east (Vastu preference) | If this matters to you, look at another design or move the room. It is a preference, not a building rule. | Note |
| VR-OPEN-02 | Balcony is not on the north or east (Vastu preference) | If this matters to you, look at another design or move the room. It is a preference, not a building rule. | Note |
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
| PL-CIRC-01 | A passage is narrow | Make the passage wider, or ask your architect if the width is enough. |  |
| PL-ACC-01 | A door is narrow for a wheelchair | Make the door wider if anyone at home uses a wheelchair or a walker. | Needs attention |
| PL-ACC-02 | No space to turn a wheelchair | Move furniture or make the room larger if anyone at home uses a wheelchair. | Needs attention |
| PL-CHECK-ERR | One check could not run | Tidy the walls and rooms here, then look at the checks again. | Needs attention |
| PL-GEN-ROOMS | Room sizes started from Tatva's room table | Nothing to do. Change any room size you like. |  |
| PL-GEN-SCORE | How Tatva ranked this design | Nothing to do. |  |
| PL-GEN-STAIR | The floors are not joined by a stair | Add a stair between the floors. |  |
| PL-GEN-ADJ | Rooms that should touch do not | Move the rooms so they touch, for example a bedroom and its bathroom. |  |

## Vastu rules in use (SD-13 option A, BF-195)

SD-13 was DECIDED on 16 Nov 2026 (delegated by the founder) as option A: popular practice from dated guides is the default Vastu set, and older texts that differ are shown as notes. A BF-190 candidate is on when BF-190 verified it, at least two dated popular guides (2021 or later) in its own sources agree, and no dated popular guide read by BF-190 puts the main placement elsewhere (D-BF-1950). A zone named by one dated guide only, or only by an older text, is not matched (D-BF-1951). Every rule is a preference, never a building rule or a blocker: building rules always come first. The rules are data in `packages/design/src/plan/vastu/rules/` (`default.ts`, `sd13-a.ts`); `vastu/rules.test.ts` holds the counts. "Read from the plan" is Yes when the engine can give the rule a status from the drawing today; the others show as Not evaluated with their reason. Avoid rules (five or more zones match) are judged by the room that matches least (D-BF-1954).

Active: 30 rules.

| Id | Rule | Zones that match | Priority | Read from the plan | Dated guides | Dated guides read | Notes from older texts |
|---|---|---|---|---|---|---|---|
| VR-ROOM-05 | Kitchen in the south-east or north-west | south-east, north-west | strongly_preferred | Yes | 4 | Basic Vastu tips for home, Mohita Adhvaryu, DesignCafe (26 Jan 2026); Basic Vastu for home, Livspace (14 Sep 2022); Vastu-friendly home design: a complete guide, Houseyog Editorial Team (updated 6 Mar 2026); Vastu tips for buying, renting a house, flat, Agnelo Pires, The Goan (11 Sep 2021) | Some older texts place the kitchen in the north or north-east instead (Manasara, 1933 translation, chapter 36). The Brihat Samhita agrees with the south-east. |
| VR-ROOM-02 | Master bedroom in the south-west | south-west | strongly_preferred | Yes | 4 | Basic Vastu tips for home, Mohita Adhvaryu, DesignCafe (26 Jan 2026); Basic Vastu for home, Livspace (14 Sep 2022); Vastu-friendly home design: a complete guide, Houseyog Editorial Team (updated 6 Mar 2026); What is the best bedroom direction according to Vastu, Thejus K S, Interior Company (21 Jan 2026) | The older texts Tatva read (Brihat Samhita, Manasara) give no direction for a main bedroom. |
| VR-ROOM-07 | Pooja room in the north-east | north-east | strongly_preferred | Yes | 3 | Basic Vastu tips for home, Mohita Adhvaryu, DesignCafe (26 Jan 2026); Complete guide to Vastu Shastra for home plans and directions, L&T Realty (13 Nov 2025); Vastu-friendly home design: a complete guide, Houseyog Editorial Team (updated 6 Mar 2026) | Some older texts place the room for worship in the north-west instead (Manasara, 1933 translation, chapter 36). The Brihat Samhita agrees with the north-east. |
| VR-SITE-02 | Plot shape | none (advice) | preferred | No | 2 | Complete guide to Vastu Shastra for home plans and directions, L&T Realty (13 Nov 2025); Vastu tips for buying, renting a house, flat, Agnelo Pires, The Goan (11 Sep 2021) | None |
| VR-ENT-01 | Main door in the north, north-east or east | north, north-east, east | strongly_preferred | Yes | 4 | Basic Vastu tips for home, Mohita Adhvaryu, DesignCafe (26 Jan 2026); Basic Vastu for home, Livspace (14 Sep 2022); Vastu tips for buying, renting a house, flat, Agnelo Pires, The Goan (11 Sep 2021); Vastu-friendly home design: a complete guide, Houseyog Editorial Team (updated 6 Mar 2026) | None |
| VR-ENT-04 | Main door away from the south-west | all but south-west and centre | preferred | Yes | 3 | Complete guide to Vastu Shastra for home plans and directions, L&T Realty (13 Nov 2025); Vastu-friendly home design: a complete guide, Houseyog Editorial Team (updated 6 Mar 2026); Vastu tips for home, Team Digit, Digit Insurance (updated 17 Sep 2026) | None |
| VR-ROOM-01 | Living room in the north, north-east, east or north-west | north, north-east, east, north-west | preferred | Yes | 4 | Basic Vastu tips for home, Mohita Adhvaryu, DesignCafe (26 Jan 2026); Complete guide to Vastu Shastra for home plans and directions, L&T Realty (13 Nov 2025); Vastu-friendly home design: a complete guide, Houseyog Editorial Team (updated 6 Mar 2026); Vastu tips for buying, renting a house, flat, Agnelo Pires, The Goan (11 Sep 2021) | None |
| VR-ROOM-04 | Guest bedroom in the north-west | north-west, north, east | optional | No | 2 | Vastu tips for home, Team Digit, Digit Insurance (updated 17 Sep 2026); What is the best bedroom direction according to Vastu, Thejus K S, Interior Company (21 Jan 2026) | None |
| VR-ROOM-06 | Kitchen away from the north-east and south-west | all but north-east and south-west and centre | preferred | Yes | 2 | Complete guide to Vastu Shastra for home plans and directions, L&T Realty (13 Nov 2025); Vastu tips for home, Team Digit, Digit Insurance (updated 17 Sep 2026) | Some older texts place the kitchen in the north or north-east (Manasara, 1933 translation, chapter 36). |
| VR-ROOM-08 | Pooja room not under the stairs or next to a toilet | none (advice) | preferred | No | 3 | Complete guide to Vastu Shastra for home plans and directions, L&T Realty (13 Nov 2025); Vastu tips for home, Team Digit, Digit Insurance (updated 17 Sep 2026); Vastu tips for bathroom and toilets, Jahanavi Arora, Interior Company (updated 17 Nov 2025) | None |
| VR-ROOM-09 | Dining close to the kitchen | none (advice) | preferred | No | 2 | Complete guide to Vastu Shastra for home plans and directions, L&T Realty (13 Nov 2025); Complete Vastu guide for home construction: room-wise tips, acchelp.in (author Sam) (30 Dec 2025) | None |
| VR-ROOM-11 | Toilets and bathrooms in the north-west or west | north-west, west, north | preferred | Yes | 4 | Basic Vastu for home, Livspace (14 Sep 2022); Complete guide to Vastu Shastra for home plans and directions, L&T Realty (13 Nov 2025); Vastu tips for bathroom and toilets, Jahanavi Arora, Interior Company (updated 17 Nov 2025); Vastu for toilets, Team TDJI, The Decor Journal India (6 Sep 2021) | None |
| VR-ROOM-14 | Store room in the south-west | south-west | optional | No | 2 | Vastu-friendly home design: a complete guide, Houseyog Editorial Team (updated 6 Mar 2026); Vastu tips for home, Team Digit, Digit Insurance (updated 17 Sep 2026) | Some older texts put the granary and treasury in the north-west (Brihat Samhita, 1884 translation, verse 53.118). |
| VR-ROOM-15 | Bedrooms away from the south-east | all but south-east and centre | optional | Yes | 3 | Basic Vastu for home, Livspace (14 Sep 2022); Vastu tips for kids' room, Nikita Raikwar, DesignCafe (12 Sep 2025); What is the best bedroom direction according to Vastu, Thejus K S, Interior Company (21 Jan 2026) | None |
| VR-INT-01 | Facing east while cooking | none (advice) | preferred | No | 3 | Complete guide to Vastu Shastra for home plans and directions, L&T Realty (13 Nov 2025); Complete Vastu guide for home construction: room-wise tips, acchelp.in (author Sam) (30 Dec 2025); Vastu tips for home, Team Digit, Digit Insurance (updated 17 Sep 2026) | None |
| VR-INT-02 | Head of the bed not toward the north | none (advice) | strongly_preferred | No | 3 | Basic Vastu for home, Livspace (14 Sep 2022); Vastu tips for home, Team Digit, Digit Insurance (updated 17 Sep 2026); What is the best bedroom direction according to Vastu, Thejus K S, Interior Company (21 Jan 2026) | Some older texts also advise against sleeping with the head toward the west (Brihat Samhita, 1884 translation, verse 53.124). |
| VR-INT-03 | Head of the bed toward the south or east | none (advice) | optional | No | 3 | What is the best bedroom direction according to Vastu, Thejus K S, Interior Company (21 Jan 2026); Vastu tips for kids' room, Nikita Raikwar, DesignCafe (12 Sep 2025); Basic Vastu for home, Livspace (14 Sep 2022) | None |
| VR-INT-04 | Facing east while praying | none (advice) | optional | No | 3 | Complete guide to Vastu Shastra for home plans and directions, L&T Realty (13 Nov 2025); Complete Vastu guide for home construction: room-wise tips, acchelp.in (author Sam) (30 Dec 2025); Vastu tips for home, Team Digit, Digit Insurance (updated 17 Sep 2026) | None |
| VR-INT-05 | Larger windows on the north and east | north, east, north-east | optional | No | 3 | Complete guide to Vastu Shastra for home plans and directions, L&T Realty (13 Nov 2025); Complete Vastu guide for home construction: room-wise tips, acchelp.in (author Sam) (30 Dec 2025); Vastu-friendly home design: a complete guide, Houseyog Editorial Team (updated 6 Mar 2026) | None |
| VR-INT-06 | Heavy furniture in the south, south-west or west | south, south-west, west | optional | No | 3 | Basic Vastu tips for home, Mohita Adhvaryu, DesignCafe (26 Jan 2026); Complete guide to Vastu Shastra for home plans and directions, L&T Realty (13 Nov 2025); Vastu tips for home, Team Digit, Digit Insurance (updated 17 Sep 2026) | None |
| VR-INT-07 | No heavy furniture in the north-east | all but north-east and centre | optional | No | 2 | Vastu-friendly home design: a complete guide, Houseyog Editorial Team (updated 6 Mar 2026); Vastu tips for buying, renting a house, flat, Agnelo Pires, The Goan (11 Sep 2021) | None |
| VR-INT-08 | Bed not facing the door | none (advice) | preferred | No | 2 | What is the best bedroom direction according to Vastu, Thejus K S, Interior Company (21 Jan 2026); Vastu tips for home, Team Digit, Digit Insurance (updated 17 Sep 2026) | Some older texts also advise against a bed under a beam (Brihat Samhita, 1884 translation, verse 53.124). |
| VR-WATER-02 | Overhead water tank in the south-west or west | south-west, west | optional | No | 3 | Basic Vastu for home, Livspace (14 Sep 2022); Vastu-friendly home design: a complete guide, Houseyog Editorial Team (updated 6 Mar 2026); Vastu tips for home, Team Digit, Digit Insurance (updated 17 Sep 2026) | None |
| VR-WATER-03 | Basins, showers and taps on the north or east side | north, east, north-east | optional | No | 2 | Vastu tips for bathroom and toilets, Jahanavi Arora, Interior Company (updated 17 Nov 2025); Vastu for toilets, Team TDJI, The Decor Journal India (6 Sep 2021) | None |
| VR-WATER-04 | Floor drains toward the north or east | north, east, north-east | optional | No | 2 | Vastu for toilets, Team TDJI, The Decor Journal India (6 Sep 2021); Vastu tips for bathroom and toilets, Jahanavi Arora, Interior Company (updated 17 Nov 2025) | None |
| VR-STAIR-02 | No staircase in the north-east | all but north-east and centre | preferred | Yes | 3 | Vastu-friendly home design: a complete guide, Houseyog Editorial Team (updated 6 Mar 2026); How to design your staircase as per Vastu: a complete guide, Casagrand (24 Dec 2024); Best direction for staircase as per Vastu Shastra, L&T Realty (24 Jul 2026) | None |
| VR-STAIR-03 | Stairs turn clockwise going up | none (advice) | optional | No | 2 | How to design your staircase as per Vastu: a complete guide, Casagrand (24 Dec 2024); Best direction for staircase as per Vastu Shastra, L&T Realty (24 Jul 2026) | None |
| VR-OPEN-01 | More open space on the north and east | north, east, north-east | preferred | No | 3 | Vastu-friendly home design: a complete guide, Houseyog Editorial Team (updated 6 Mar 2026); Complete guide to Vastu Shastra for home plans and directions, L&T Realty (13 Nov 2025); Vastu tips for buying, renting a house, flat, Agnelo Pires, The Goan (11 Sep 2021) | None |
| VR-OPEN-02 | Balcony on the north or east | north, east, north-east | optional | Yes | 3 | Complete guide to Vastu Shastra for home plans and directions, L&T Realty (13 Nov 2025); Vastu-friendly home design: a complete guide, Houseyog Editorial Team (updated 6 Mar 2026); Complete Vastu guide for home construction: room-wise tips, acchelp.in (author Sam) (30 Dec 2025) | None |
| VR-OPEN-03 | Keep the centre of the home open | centre | preferred | No | 3 | Complete guide to Vastu Shastra for home plans and directions, L&T Realty (13 Nov 2025); Vastu tips for home, Team Digit, Digit Insurance (updated 17 Sep 2026); Best direction for staircase as per Vastu Shastra, L&T Realty (24 Jul 2026) | None |

Left off: 15 candidates, listed in Advanced as "Proposed, not yet in use".

| Id | Candidate | Why it is off |
|---|---|---|
| VR-SITE-01 | Which way the plot faces | One dated popular source (Digit 2026); UltraTech is undated. |
| VR-SITE-03 | Slope of the ground | Sources disagree: UltraTech calls a south-west slope good, and the Brihat Samhita asks for level ground. |
| VR-SITE-04 | A road that ends straight at the plot | One dated popular source (The Goan 2021). |
| VR-SITE-05 | What is around the plot | One dated popular source (The Goan 2021). |
| VR-ENT-02 | Main door on a west-facing plot | Sources disagree: Digit (2026) puts the west-side door on a different square (Varun pada), not the north-west end. |
| VR-ENT-03 | Main door on a south-facing plot | Sources disagree: Digit (2026) puts the south-side door toward the west end, against L&T Realty, acchelp and Houseyog. |
| VR-ENT-05 | Entrance position by plan square (pada) | Not verified by BF-190 (no square model; texts differ). |
| VR-ENT-06 | Nothing directly in front of the entrance | One dated popular source (The Goan 2021). |
| VR-ROOM-03 | Children's bedroom in the west or north-west | Sources disagree: DesignCafe and Interior Company say west or north-west, Livspace says south-west, Digit says north-east. |
| VR-ROOM-10 | Dining area zone | One dated popular source (Digit 2026), and the Manasara names other zones. |
| VR-ROOM-12 | No toilet in the north-east | Sources disagree: The Decor Journal (2021) ranks the north-east as next best for a toilet, against the others. |
| VR-ROOM-13 | Utility area in the north-west | Not verified by BF-190 (one clear source). |
| VR-WATER-01 | Well, borewell or underground tank in the north-east | One dated popular source (Houseyog 2026); the Manasara also names other squares. |
| VR-WATER-05 | Fountain or aquarium in the north or north-east | Not verified by BF-190 (one source gives the direction). |
| VR-STAIR-01 | Staircase in the south, south-west or west | Sources disagree: Digit (2026) lists the south-east as best, and Casagrand (2024) names the south-east for east-facing homes. |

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
