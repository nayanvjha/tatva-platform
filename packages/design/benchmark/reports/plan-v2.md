# Plan generator benchmark: plan-v2

Fixtures: 42 synthetic briefs: a regression set, not a measure of homeowner satisfaction. Run date: 2026-11-14. Runtimes are machine-specific: measured in Node on the laptop that ran the script.

Generator v1 runs only with no plot or a rectangular buildable area; on L-shaped and splayed plots it cannot run, so the "comparable" columns use only the briefs both engines laid out. Both engines are measured with the same v2 scorer.

| Metric                            | v1 (all it ran) | v2 (all) | v1 (comparable) | v2 (comparable) |
| --------------------------------- | --------------- | -------- | --------------- | --------------- |
| Fixtures run                      | 34              | 42       | 14              | 14              |
| Variants returned                 | 16              | 112      | 16              | 42              |
| Validity                          | 100%            | 100%     | 100%            | 100%            |
| Reachability                      | 100%            | 100%     | 100%            | 100%            |
| `must` adjacency met              | 97.4%           | 100%     | 97.4%           | 100%            |
| `should` adjacency met            | 57.9%           | 83.3%    | 57.9%           | 86.2%           |
| Mean area error                   | 20.2%           | 15.9%    | 20.2%           | 15%             |
| Largest area error                | 152.2%          | 99.4%    | 152.2%          | 72.5%           |
| Room minimum warnings per variant | 0               | 1.6      | 0               | 1.6             |
| Least variant distance            | 0               | 0.333    | 0               | 0.333           |
| Refusals as expected              | 52.9%           | 100%     | 100%            | 100%            |
| Runtime median per brief (ms)     | 6.8             | 118.9    | 6.8             | 123             |
| Runtime p95 per brief (ms)        | 11.3            | 220.9    | 9.1             | 238.6           |
| Determinism                       | 100%            | 100%     | 100%            | 100%            |

## Targets (DS-019 sub-task 16, D-DS-159)

| Target                                         | Bar                                                  | Measured      | Met | Kind                   |
| ---------------------------------------------- | ---------------------------------------------------- | ------------- | --- | ---------------------- |
| Validity (no errors)                           | 100 per cent of returned variants                    | 100 per cent  | yes | hard (test asserts it) |
| Reachability                                   | 100 per cent                                         | 100 per cent  | yes | hard (test asserts it) |
| `must` adjacency                               | 100 per cent                                         | 100 per cent  | yes | hard (test asserts it) |
| Refusals as expected                           | 100 per cent                                         | 100 per cent  | yes | hard (test asserts it) |
| Determinism                                    | 100 per cent                                         | 100 per cent  | yes | hard (test asserts it) |
| `should` adjacency against v1                  | at least v1's 57.9 per cent on the briefs v1 can run | 86.2 per cent | yes | reported               |
| Mean area error against v1                     | at most v1's 20.2 per cent on the briefs v1 can run  | 15 per cent   | yes | reported               |
| Runtime p95 per brief (Node, machine-specific) | under 2,000 ms                                       | 220.9 ms      | yes | reported               |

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

Each number counts layouts with at least one such finding, not findings. A limit shows "Not checked" when no rule gives it, two rules could apply, or the rule set is not in this version of Tatva; it never shows 0 for a limit that was not checked. They stay screening warnings in their wording; since BF-042 the v2 and multi-floor engines treat them as hard limits and never return a layout with one; since BF-043 v1 runs through the same filter (`generateHome`).

| Engine          | Layouts with a plot limit finding                                                   |
| --------------- | ----------------------------------------------------------------------------------- |
| v1 (all it ran) | 0 of 16 (PL-SITE-01 0, PL-SITE-02 0, PL-SITE-03 0, PL-SITE-04 0; checks skipped 0)  |
| v2 (all)        | 0 of 112 (PL-SITE-01 0, PL-SITE-02 0, PL-SITE-03 0, PL-SITE-04 0; checks skipped 0) |
| v1 (comparable) | 0 of 16 (PL-SITE-01 0, PL-SITE-02 0, PL-SITE-03 0, PL-SITE-04 0; checks skipped 0)  |
| v2 (comparable) | 0 of 42 (PL-SITE-01 0, PL-SITE-02 0, PL-SITE-03 0, PL-SITE-04 0; checks skipped 0)  |

| Fixture               | Shape     | Plot area (m²) | Coverage limit used | FAR limit used | v1 variants | v1 with a limit | v2 variants | v2 PL-SITE-01 | v2 PL-SITE-02 | v2 PL-SITE-03 | v2 PL-SITE-04 | v2 with a limit | v2 checks skipped |
| --------------------- | --------- | -------------- | ------------------- | -------------- | ----------- | --------------- | ----------- | ------------- | ------------- | ------------- | ------------- | --------------- | ----------------- |
| s01-rect-top          | rectangle | 216            | 65%                 | 1.8            | 1           | 0               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| s02-rect-right        | rectangle | 240            | 65%                 | 1.8            | 1           | 0               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| s03-rect-bottom       | rectangle | 234            | 65%                 | 1.8            | 1           | 0               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| s04-rect-left         | rectangle | 192            | 65%                 | 1.8            | refused     | -               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| s05-rect-noroad       | rectangle | 130            | 65%                 | 1.8            | refused     | -               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| s06-rect-4bhk         | rectangle | 432            | 55%                 | 1.65           | refused     | -               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| l01-lshape-2bhk       | l_shape   | 228            | 65%                 | 1.8            | cannot run  | -               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| l02-lshape-3bhk-vastu | l_shape   | 272            | 55%                 | 1.65           | cannot run  | -               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| l03-lshape-1bhk       | l_shape   | 148            | 65%                 | 1.8            | cannot run  | -               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| l04-lshape-3bhk       | l_shape   | 318            | 55%                 | 1.65           | cannot run  | -               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| t01-trap-2bhk         | trapezoid | 208            | 65%                 | 1.8            | cannot run  | -               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| t02-trap-3bhk         | trapezoid | 261            | 55%                 | 1.65           | cannot run  | -               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| t03-trap-narrowing    | trapezoid | 204            | 65%                 | 1.8            | cannot run  | -               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| t04-trap-4bhk         | trapezoid | 407            | 55%                 | 1.65           | cannot run  | -               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| c01-corner-2bhk       | corner    | 208            | 65%                 | 1.8            | refused     | -               | 2           | 0             | 0             | 0             | 0             | 0               | 0                 |
| c02-corner-3bhk       | corner    | 270            | 55%                 | 1.65           | refused     | -               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| c03-corner-1bhk       | corner    | 143            | 65%                 | 1.8            | refused     | -               | 2           | 0             | 0             | 0             | 0             | 0               | 0                 |
| c04-corner-4bhk       | corner    | 456            | 55%                 | 1.65           | refused     | -               | 3           | 0             | 0             | 0             | 0             | 0               | 0                 |
| x03-setbacks-collapse | rectangle | 72             | 65%                 | 1.8            | refused     | -               | refused     | -             | -             | -             | -             | -               | -                 |
| x04-site-too-small    | rectangle | 90             | 65%                 | 1.8            | refused     | -               | refused     | -             | -             | -             | -             | -               | -                 |

## Per fixture

| Fixture               | Shape     | v1 variants | v1 should | v1 area error | v2 variants | v2 should | v2 area error | v2 scores  | v2 ms |
| --------------------- | --------- | ----------- | --------- | ------------- | ----------- | --------- | ------------- | ---------- | ----- |
| r01-1bhk-small        | none      | refused     | -         | -             | 3           | 13/15     | 12.4          | 85, 77, 91 | 121.9 |
| r02-1bhk-open         | none      | refused     | -         | -             | 3           | 13/15     | 18.7          | 84, 72, 86 | 102.6 |
| r03-2bhk-default      | none      | refused     | -         | -             | 3           | 18/21     | 9.5           | 89, 86, 86 | 97.6  |
| r04-2bhk-vastu-n      | none      | refused     | -         | -             | 3           | 18/21     | 11.1          | 90, 83, 87 | 123.3 |
| r05-2bhk-elders       | none      | 1           | 5/9       | 28.9          | 3           | 22/27     | 12.7          | 85, 81, 84 | 143.2 |
| r06-2bhk-wide         | none      | 2           | 9/14      | 13.3          | 3           | 18/21     | 13            | 81, 88, 87 | 118.9 |
| r07-2bhk-narrow       | none      | 1           | 3/7       | 17.3          | 3           | 19/21     | 17.1          | 89, 77, 86 | 115.4 |
| r08-3bhk-default      | none      | 1           | 6/10      | 12.3          | 3           | 28/30     | 14.6          | 90, 82, 90 | 139.4 |
| r09-3bhk-vastu-e      | none      | 1           | 6/9       | 36.9          | 3           | 23/27     | 19.3          | 83, 73, 89 | 134.9 |
| r10-3bhk-wfh          | none      | refused     | -         | -             | 3           | 22/27     | 10.4          | 86, 84, 90 | 161.3 |
| r11-3bhk-large        | none      | refused     | -         | -             | 3           | 24/30     | 19.9          | 81, 75, 79 | 175   |
| r12-3bhk-open-vastu-w | none      | 2           | 12/20     | 13.1          | 3           | 28/30     | 13.6          | 92, 82, 90 | 139.6 |
| r13-4bhk              | none      | refused     | -         | -             | 3           | 29/39     | 24.4          | 77, 64, 82 | 194   |
| r14-4bhk-family       | none      | 1           | 7/12      | 17.6          | 3           | 32/36     | 20.2          | 83, 77, 85 | 231.3 |
| r15-4bhk-vastu-s      | none      | 1           | 8/15      | 22.7          | 3           | 31/45     | 22.3          | 74, 69, 77 | 238.6 |
| r16-4bhk-large        | none      | refused     | -         | -             | 3           | 26/36     | 25.5          | 71, 68, 83 | 153.5 |
| r17-1bhk-vastu-s      | none      | 1           | 3/5       | 3.7           | 3           | 13/15     | 12.2          | 87, 75, 92 | 65.8  |
| r18-2bhk-foyer-w      | none      | 1           | 4/8       | 25.7          | 3           | 21/24     | 14.9          | 87, 82, 83 | 89.9  |
| r19-3bhk-children-n   | none      | 1           | 6/10      | 24.5          | 3           | 28/30     | 13            | 89, 84, 90 | 123   |
| r20-2bhk-house        | none      | refused     | -         | -             | 3           | 19/24     | 11            | 87, 83, 88 | 96.9  |
| s01-rect-top          | rectangle | 1           | 3/7       | 19.4          | 3           | 18/21     | 11.5          | 88, 86, 86 | 108.2 |
| s02-rect-right        | rectangle | 1           | 6/8       | 32.8          | 3           | 21/24     | 9.6           | 88, 88, 86 | 91.9  |
| s03-rect-bottom       | rectangle | 1           | 6/11      | 15            | 3           | 29/33     | 16.6          | 87, 79, 86 | 135.4 |
| s04-rect-left         | rectangle | refused     | -         | -             | 3           | 18/21     | 9.3           | 88, 88, 84 | 89    |
| s05-rect-noroad       | rectangle | refused     | -         | -             | 3           | 19/21     | 9             | 90, 83, 95 | 81.5  |
| s06-rect-4bhk         | rectangle | refused     | -         | -             | 3           | 29/39     | 19.7          | 78, 76, 80 | 171.6 |
| l01-lshape-2bhk       | l_shape   | cannot run  | -         | -             | 3           | 18/21     | 22.3          | 83, 77, 82 | 114.1 |
| l02-lshape-3bhk-vastu | l_shape   | cannot run  | -         | -             | 3           | 21/24     | 25.2          | 83, 78, 80 | 91.9  |
| l03-lshape-1bhk       | l_shape   | cannot run  | -         | -             | 3           | 13/15     | 12.9          | 95, 76, 83 | 87.2  |
| l04-lshape-3bhk       | l_shape   | cannot run  | -         | -             | 3           | 26/36     | 29.7          | 72, 82, 65 | 103.6 |
| t01-trap-2bhk         | trapezoid | cannot run  | -         | -             | 3           | 25/27     | 14            | 89, 91, 85 | 220.9 |
| t02-trap-3bhk         | trapezoid | cannot run  | -         | -             | 3           | 21/24     | 12.3          | 89, 86, 84 | 160.6 |
| t03-trap-narrowing    | trapezoid | cannot run  | -         | -             | 3           | 18/21     | 11.4          | 87, 86, 85 | 158.6 |
| t04-trap-4bhk         | trapezoid | cannot run  | -         | -             | 3           | 32/39     | 18.4          | 81, 81, 80 | 198.2 |
| c01-corner-2bhk       | corner    | refused     | -         | -             | 2           | 12/14     | 11.4          | 89, 86     | 63.2  |
| c02-corner-3bhk       | corner    | refused     | -         | -             | 3           | 23/27     | 18            | 85, 74, 87 | 162.2 |
| c03-corner-1bhk       | corner    | refused     | -         | -             | 2           | 12/12     | 18.8          | 86, 92     | 57.4  |
| c04-corner-4bhk       | corner    | refused     | -         | -             | 3           | 26/39     | 19.7          | 75, 72, 76 | 188.9 |
| x01-too-narrow        | none      | refused     | -         | -             | refused     | -         | -             | -          | 0.1   |
| x02-too-many-rooms    | none      | refused     | -         | -             | refused     | -         | -             | -          | 0.2   |
| x03-setbacks-collapse | rectangle | refused     | -         | -             | refused     | -         | -             | -          | 0.2   |
| x04-site-too-small    | rectangle | refused     | -         | -             | refused     | -         | -             | -          | 0.9   |
