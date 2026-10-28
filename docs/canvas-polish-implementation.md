# Canvas polish release

28 October 2026, branch `canvas-polish`, after the first-open release. The founder asked for the Canvas and Ideas polish from `TATVA-DOCS/23-APP-UI-AUDIT/02_CANVAS_BOARDS_AI.md`: the C-01 hero, the C-02 viewer, the save sheet, board actions and the search filter fix. Mobile only: no API, contract or database change, so it ships as an EAS update on runtime 0.2.0.

| Screen | What changed |
|---|---|
| C-01 Canvas and Ideas | Editorial hero (eyebrow, display title, promise line, bundled arch photo `assets/canvas/arch.jpg`, "Create a board" while boards are on, "Design with AI" only while AI is on), the rule and "How ideas are ordered" sheet, a Filters button with a count, room chips starting with "All", a pinned copy of the segments and search once they reach the top, filters-only result summaries with removable chips and Clear all, offline reasons. |
| C-03 Search | Filters apply without typed text: a filters-only search loads `GET /ideas` with the feed query, and the count reads from one 50-item page ("Show N ideas" or "Show ideas"). The focus page (field, Cancel, recent searches for the session, Rooms and Styles suggestions) and a separate "Filter ideas" sheet. |
| C-02 Idea detail | Full-bleed photo with an on-image app bar and "n of N" counter, the viewer over every photo of the project with pairs, the maker card (avatar, business and trade, "Verified by Tatva" row opening H-33, View profile), a sticky Save and Message bar, fact tags, description, "Find {trade} professionals in {area}", "More from this project" and "More from {first}", related ideas in the masonry with "How related ideas are chosen", Report in the overflow, the AI-declared pill. |
| C-04 Save sheet | Thumbnail, live status and Done; checkbox rows in Suggested (with its reason) and Recent boards, save and unsave on several boards, New board in place, All boards with search; the closing toast with Change or See board. |
| B-01, B-02 Boards | Visual first-time and guest states with example tiles (`assets/boards/example-real-work.jpg`), privacy line on every card, source captions on board tiles, typographic cover, "Take this board further". |

An independent review before shipping found and the agents fixed: feed stuck on the skeleton when a restart did not change the query, stale first pages, the header remounting when the list emptied, quick unsaves restoring a deleted save, a 404 on remove blanking the sheet, the on-image bar swallowing taps.

Left out, each needing data or a phase that does not exist yet: room counts for chips, an exact count above 50 for filters-only searches, recent searches kept across launches, B-04 canvas editor and "Arrange on canvas", Shop and AI board items, saved state on feed tiles before the sheet is opened once, per-photo "You reported this".
