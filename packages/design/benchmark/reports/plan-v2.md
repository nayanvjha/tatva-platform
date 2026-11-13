# Plan generator benchmark: plan-v2

Fixtures: 42 synthetic briefs: a regression set, not a measure of homeowner satisfaction. Run date: 2026-11-14. Runtimes are machine-specific: measured in Node on the laptop that ran the script.

Generator v1 runs only with no plot or a rectangular buildable area; on L-shaped and splayed plots it cannot run, so the "comparable" columns use only the briefs both engines laid out. Both engines are measured with the same v2 scorer.

| Metric                            | v1 (all it ran) | v2 (all) | v1 (comparable) | v2 (comparable) |
| --------------------------------- | --------------- | -------- | --------------- | --------------- |
| Fixtures run                      | 34              | 42       | 30              | 30              |
| Variants returned                 | 89              | 112      | 89              | 88              |
| Validity                          | 100%            | 100%     | 100%            | 100%            |
| Reachability                      | 100%            | 100%     | 100%            | 100%            |
| `must` adjacency met              | 100%            | 100%     | 100%            | 100%            |
| `should` adjacency met            | 62.7%           | 83.6%    | 62.7%           | 83.4%           |
| Mean area error                   | 22.3%           | 15.9%    | 22.3%           | 15.3%           |
| Largest area error                | 222.2%          | 99.4%    | 222.2%          | 99.4%           |
| Room minimum warnings per variant | 1.6             | 1.6      | 1.6             | 1.7             |
| Least variant distance            | 0               | 0.333    | 0               | 0.333           |
| Refusals as expected              | 100%            | 100%     | 100%            | 100%            |
| Runtime median per brief (ms)     | 4.9             | 170.2    | 5.2             | 177.9           |
| Runtime p95 per brief (ms)        | 9.2             | 310.8    | 9.2             | 313.9           |
| Determinism                       | 100%            | 100%     | 100%            | 100%            |

## Targets (DS-019 sub-task 16, D-DS-159)

| Target                                         | Bar                                                  | Measured      | Met | Kind                   |
| ---------------------------------------------- | ---------------------------------------------------- | ------------- | --- | ---------------------- |
| Validity (no errors)                           | 100 per cent of returned variants                    | 100 per cent  | yes | hard (test asserts it) |
| Reachability                                   | 100 per cent                                         | 100 per cent  | yes | hard (test asserts it) |
| `must` adjacency                               | 100 per cent                                         | 100 per cent  | yes | hard (test asserts it) |
| Refusals as expected                           | 100 per cent                                         | 100 per cent  | yes | hard (test asserts it) |
| Determinism                                    | 100 per cent                                         | 100 per cent  | yes | hard (test asserts it) |
| `should` adjacency against v1                  | at least v1's 62.7 per cent on the briefs v1 can run | 83.4 per cent | yes | reported               |
| Mean area error against v1                     | at most v1's 22.3 per cent on the briefs v1 can run  | 15.3 per cent | yes | reported               |
| Runtime p95 per brief (Node, machine-specific) | under 2,000 ms                                       | 310.8 ms      | yes | reported               |

## What each metric means

- **Validity:** the share of returned layouts with no error from the plan checks (rooms closed by walls, no walls on top of each other, every door and window fits its wall).
- **Reachability:** the share of returned layouts where every room can be reached through doors from the main door.
- **`must` adjacency:** rules a layout must meet (an attached bathroom opens from its own bedroom; the main door opens into the foyer or living room), as a share of all such rules over all layouts.
- **`should` adjacency:** rules a good layout meets (kitchen beside dining, utility beside kitchen, bedrooms on an outside wall, wet rooms together, and so on), as a share.
- **Area error:** how far each room's floor area (inside the walls) is from its share of the brief's target areas, as a percentage of that share; the mean over rooms, then over layouts, and the largest single room.
- **Room minimum warnings:** how many rooms are under the Haryana Building Code 2017 minimum area or width, per layout (warnings to review, not errors).
- **Least variant distance:** for each brief, the smallest share of room pairs that touch in one layout and not in another; the lowest over all briefs. 0 means two layouts have the same room neighbours.
- **Refusals as expected:** the share of briefs where the engine refused exactly when the fixture says it should (too small, too many rooms, setbacks leaving nothing).
- **Runtime:** time for one brief (all variants) in Node, median and 95th percentile over the briefs. Machine-specific; a busy laptop is slower.
- **Determinism:** the share of briefs where two runs gave byte-identical output.

## Plot limits (site findings)

Counted by BF-040 for every returned layout on the 20 fixtures with a plot, from the same plan checks as the validity column.

- **PL-SITE-01, outside the buildable area:** a wall or column goes past the setback line (the strip along each plot edge that must stay open).
- **PL-SITE-02, how much of the plot the house may cover:** the largest floor footprint is a bigger share of the plot than the ground coverage limit allows.
- **PL-SITE-03, how much you are allowed to build in total:** the floor area of every floor at or above the ground, divided by the plot area (FAR), is over the limit.
- **PL-SITE-04, height or floors:** the home is taller, or has more floors, than the limit allows (checked only when the rule is known).
- **Checks skipped (ambiguous):** layouts where two rules could apply to a limit, so that check is skipped until the person chooses; counted apart, not as a broken limit.

Each number counts layouts with at least one such finding, not findings. A limit shows "Not checked" when no rule gives it, two rules could apply, or the rule set is not in this version of Tatva; it never shows 0 for a limit that was not checked. They stay screening warnings in their wording; since BF-042 the v2 and multi-floor engines treat them as hard limits and never return a layout with one (v1 waits on BF-043).

| Engine          | Layouts with a plot limit finding                                                   |
| --------------- | ----------------------------------------------------------------------------------- |
| v1 (all it ran) | 9 of 89 (PL-SITE-01 0, PL-SITE-02 9, PL-SITE-03 0, PL-SITE-04 0; checks skipped 0)  |
| v2 (all)        | 0 of 112 (PL-SITE-01 0, PL-SITE-02 0, PL-SITE-03 0, PL-SITE-04 0; checks skipped 0) |
| v1 (comparable) | 9 of 89 (PL-SITE-01 0, PL-SITE-02 9, PL-SITE-03 0, PL-SITE-04 0; checks skipped 0)  |
| v2 (comparable) | 0 of 88 (PL-SITE-01 0, PL-SITE-02 0, PL-SITE-03 0, PL-SITE-04 0; checks skipped 0)  |

| Fixture               | Shape     | Plot area (m²) | Coverage limit used | FAR limit used | v1 variants | v1 with a limit | v2 variants | v2 PL-SITE-01 | v2 PL-SITE-02 | v2 PL-SITE-03 | v2 PL-SITE-04 | v2 with a limit | v2 checks skipped |
| --------------------- | --------- | -------------- | ------------------- | -------------- | ----------- | --------------- | ----------- | ------------- | ------------- | ------------- | ------------- | --------------- | ----------------- |
| s01-rect-top          | rectangle | 216            | 65%                 | 1.8            | 3           | 0               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| s02-rect-right        | rectangle | 240            | 65%                 | 1.8            | 3           | 0               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| s03-rect-bottom       | rectangle | 234            | 65%                 | 1.8            | 3           | 0               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| s04-rect-left         | rectangle | 192            | 65%                 | 1.8            | 3           | 0               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| s05-rect-noroad       | rectangle | 130            | 65%                 | 1.8            | 3           | 3               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| s06-rect-4bhk         | rectangle | 432            | 55%                 | 1.65           | 3           | 3               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| l01-lshape-2bhk       | l_shape   | 228            | 65%                 | 1.8            | cannot run  | -               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| l02-lshape-3bhk-vastu | l_shape   | 272            | 55%                 | 1.65           | cannot run  | -               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| l03-lshape-1bhk       | l_shape   | 148            | 65%                 | 1.8            | cannot run  | -               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| l04-lshape-3bhk       | l_shape   | 318            | 55%                 | 1.65           | cannot run  | -               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| t01-trap-2bhk         | trapezoid | 208            | 65%                 | 1.8            | cannot run  | -               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| t02-trap-3bhk         | trapezoid | 261            | 55%                 | 1.65           | cannot run  | -               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| t03-trap-narrowing    | trapezoid | 204            | 65%                 | 1.8            | cannot run  | -               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| t04-trap-4bhk         | trapezoid | 407            | 55%                 | 1.65           | cannot run  | -               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| c01-corner-2bhk       | corner    | 208            | 65%                 | 1.8            | 3           | 0               | 2           | 0             | 0             | 0             | 0             | 0               | 0                 |
| c02-corner-3bhk       | corner    | 270            | 55%                 | 1.65           | 3           | 0               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| c03-corner-1bhk       | corner    | 143            | 65%                 | 1.8            | 3           | 0               | 2           | 0             | 0             | 0             | 0             | 0               | 0                 |
| c04-corner-4bhk       | corner    | 456            | 55%                 | 1.65           | 3           | 3               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| x03-setbacks-collapse | rectangle | 72             | 65%                 | 1.8            | refused     | -               | refused     | -             | -             | -             | -             | -               | -                 |
| x04-site-too-small    | rectangle | 90             | 65%                 | 1.8            | refused     | -               | refused     | -             | -             | -             | -             | -               | -                 |

## Per fixture

| Fixture               | Shape     | v1 variants | v1 should | v1 area error | v2 variants | v2 should | v2 area error | v2 scores  | v2 ms |
| --------------------- | --------- | ----------- | --------- | ------------- | ----------- | --------- | ------------- | ---------- | ----- |
| r01-1bhk-small        | none      | 3           | 8/15      | 22.6          | 3           | 13/15     | 12.4          | 85, 77, 91 | 177.9 |
| r02-1bhk-open         | none      | 3           | 8/15      | 22.2          | 3           | 13/15     | 18.7          | 84, 72, 86 | 139.8 |
| r03-2bhk-default      | none      | 3           | 12/21     | 16.2          | 3           | 18/21     | 9.5           | 89, 86, 86 | 114.6 |
| r04-2bhk-vastu-n      | none      | 3           | 16/21     | 30.6          | 3           | 18/21     | 11.1          | 90, 83, 87 | 211.8 |
| r05-2bhk-elders       | none      | 3           | 19/27     | 23.5          | 3           | 25/27     | 11.1          | 92, 89, 86 | 155.9 |
| r06-2bhk-wide         | none      | 3           | 12/21     | 17.3          | 3           | 18/21     | 13            | 81, 88, 87 | 110.5 |
| r07-2bhk-narrow       | none      | 2           | 9/14      | 20.3          | 3           | 19/21     | 17.1          | 89, 77, 86 | 111   |
| r08-3bhk-default      | none      | 3           | 22/30     | 16.7          | 3           | 28/30     | 14.6          | 90, 82, 90 | 158.4 |
| r09-3bhk-vastu-e      | none      | 3           | 19/27     | 33.8          | 3           | 23/27     | 19.3          | 83, 73, 89 | 181.6 |
| r10-3bhk-wfh          | none      | 3           | 15/27     | 18.7          | 3           | 22/27     | 10.4          | 86, 84, 90 | 288.3 |
| r11-3bhk-large        | none      | 3           | 18/30     | 19.8          | 3           | 24/30     | 19.9          | 81, 75, 79 | 412.2 |
| r12-3bhk-open-vastu-w | none      | 3           | 22/30     | 15.2          | 3           | 28/30     | 13.6          | 92, 82, 90 | 220.9 |
| r13-4bhk              | none      | 3           | 21/39     | 27.5          | 3           | 29/39     | 24.4          | 77, 64, 82 | 240.4 |
| r14-4bhk-family       | none      | 3           | 25/36     | 20.9          | 3           | 32/36     | 22            | 83, 75, 85 | 310.8 |
| r15-4bhk-vastu-s      | none      | 3           | 28/45     | 26.2          | 3           | 31/45     | 22.3          | 74, 69, 77 | 286.1 |
| r16-4bhk-large        | none      | 3           | 18/36     | 28.3          | 3           | 26/36     | 25.5          | 71, 68, 83 | 206   |
| r17-1bhk-vastu-s      | none      | 3           | 10/15     | 12.6          | 3           | 13/15     | 12.2          | 87, 75, 92 | 80.2  |
| r18-2bhk-foyer-w      | none      | 3           | 15/24     | 22.8          | 3           | 21/24     | 14.9          | 87, 82, 83 | 139.1 |
| r19-3bhk-children-n   | none      | 3           | 22/30     | 21.9          | 3           | 28/30     | 13            | 89, 84, 90 | 147.6 |
| r20-2bhk-house        | none      | 3           | 12/24     | 16.5          | 3           | 19/24     | 11            | 87, 83, 88 | 120.4 |
| s01-rect-top          | rectangle | 3           | 12/21     | 17            | 3           | 18/21     | 11.5          | 88, 86, 86 | 204.1 |
| s02-rect-right        | rectangle | 3           | 19/24     | 30.5          | 3           | 21/24     | 9.6           | 88, 88, 86 | 143.1 |
| s03-rect-bottom       | rectangle | 3           | 22/33     | 18.3          | 3           | 29/33     | 16.6          | 87, 79, 86 | 289.9 |
| s04-rect-left         | rectangle | 3           | 12/21     | 14.3          | 3           | 18/21     | 9.3           | 88, 88, 84 | 201.6 |
| s05-rect-noroad       | rectangle | 3           | 14/21     | 33.1          | 3           | 19/21     | 9             | 90, 83, 95 | 172   |
| s06-rect-4bhk         | rectangle | 3           | 21/39     | 29.5          | 3           | 29/39     | 19.7          | 78, 76, 80 | 242   |
| l01-lshape-2bhk       | l_shape   | cannot run  | -         | -             | 3           | 18/21     | 22.3          | 83, 77, 82 | 179.1 |
| l02-lshape-3bhk-vastu | l_shape   | cannot run  | -         | -             | 3           | 21/24     | 25.2          | 83, 78, 80 | 139.4 |
| l03-lshape-1bhk       | l_shape   | cannot run  | -         | -             | 3           | 13/15     | 12.9          | 95, 76, 83 | 144.3 |
| l04-lshape-3bhk       | l_shape   | cannot run  | -         | -             | 3           | 26/36     | 29.7          | 72, 82, 65 | 99.8  |
| t01-trap-2bhk         | trapezoid | cannot run  | -         | -             | 3           | 25/27     | 14            | 89, 91, 85 | 260.8 |
| t02-trap-3bhk         | trapezoid | cannot run  | -         | -             | 3           | 21/24     | 12.3          | 89, 86, 84 | 170.2 |
| t03-trap-narrowing    | trapezoid | cannot run  | -         | -             | 3           | 18/21     | 11.4          | 87, 86, 85 | 184.1 |
| t04-trap-4bhk         | trapezoid | cannot run  | -         | -             | 3           | 32/39     | 18.4          | 81, 81, 80 | 265.8 |
| c01-corner-2bhk       | corner    | 3           | 15/21     | 9             | 2           | 12/14     | 11.4          | 89, 86     | 61.2  |
| c02-corner-3bhk       | corner    | 3           | 19/27     | 28.9          | 3           | 23/27     | 18            | 85, 74, 87 | 180.5 |
| c03-corner-1bhk       | corner    | 3           | 10/18     | 29.6          | 2           | 12/12     | 18.8          | 86, 92     | 77.3  |
| c04-corner-4bhk       | corner    | 3           | 21/39     | 24.3          | 3           | 26/39     | 19.7          | 75, 72, 76 | 313.9 |
| x01-too-narrow        | none      | refused     | -         | -             | refused     | -         | -             | -          | 0.1   |
| x02-too-many-rooms    | none      | refused     | -         | -             | refused     | -         | -             | -          | 0.1   |
| x03-setbacks-collapse | rectangle | refused     | -         | -             | refused     | -         | -             | -          | 0.2   |
| x04-site-too-small    | rectangle | refused     | -         | -             | refused     | -         | -             | -          | 1.3   |
