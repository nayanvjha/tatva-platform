# Plan generator benchmark: plan-v2-multifloor

Fixtures: 20 synthetic briefs: a regression set, not a measure of homeowner satisfaction. Run date: 2026-11-14. Runtimes are machine-specific: measured in Node on the laptop that ran the script.

Homes on two or three floors from generator v2 (DS-021). Each returned home is checked on every level with the plan checks.

| Metric                                                               | Value    |
| -------------------------------------------------------------------- | -------- |
| Fixtures                                                             | 20       |
| Homes returned                                                       | 48       |
| Validity                                                             | 100%     |
| Reachability across levels                                           | 100%     |
| Stair valid                                                          | 100%     |
| Void linked                                                          | 100%     |
| Exterior walls stacked                                               | 100%     |
| Wet stacking ratio, mean                                             | 0.638    |
| Wet stacking ratio, least                                            | 0        |
| Refusals as expected                                                 | 100%     |
| Determinism                                                          | 100%     |
| Runtime median per brief (ms)                                        | 158      |
| Runtime p95 per brief (ms)                                           | 312.2    |
| Slowest G+2 brief (ms)                                               | 312.2    |
| Single-floor briefs with byte-identical v2 output (DS-019 benchmark) | 42 of 42 |

## Targets (DS-021 sub-task 16, D-DS-182)

| Target                                                    | Bar                                       | Measured            | Met | Kind                   |
| --------------------------------------------------------- | ----------------------------------------- | ------------------- | --- | ---------------------- |
| Validity (no errors on any level)                         | 100 per cent                              | 100 per cent        | yes | hard (test asserts it) |
| Reachability across levels                                | 100 per cent                              | 100 per cent        | yes | hard (test asserts it) |
| Stair valid (no regulation-basis PL-STAIR warning)        | 100 per cent                              | 100 per cent        | yes | hard (test asserts it) |
| Void linked (PL-VOID-01 absent)                           | 100 per cent                              | 100 per cent        | yes | hard (test asserts it) |
| Exterior walls stacked                                    | 100 per cent                              | 100 per cent        | yes | hard (test asserts it) |
| Refusals as expected                                      | 100 per cent                              | 100 per cent        | yes | hard (test asserts it) |
| Determinism                                               | 100 per cent                              | 100 per cent        | yes | hard (test asserts it) |
| Wet stacking (mean; minimum to be set from this run)      | reported; see the decision log (D-DS-182) | mean 0.638, least 0 | yes | reported               |
| Runtime of the slowest G+2 brief (Node, machine-specific) | under the 5,000 ms API limit              | 312.2 ms            | yes | reported               |

## What each metric means

- **Validity:** no error from the plan checks on any level (rooms closed, walls not on top of each other, openings fit, the stair foot and head in closed rooms, the stair opening present).
- **Reachability across levels:** every room on every floor can be reached from a main door through doors and the stair.
- **Stair valid:** no riser, going, width or flight-length warning from a regulation-basis check (Model Building Bye-Laws 2016 values, DS-015).
- **Void linked:** the stair has its opening in the floor above, covering its footprint (PL-VOID-01 absent).
- **Exterior walls stacked:** every upper floor's outer walls lie exactly over the ground floor's.
- **Wet stacking ratio:** the share of upper-floor wet-room floor (bathrooms, kitchen, utility) over wet-room floor on the floor below; 1 means every upper wet room sits over one. Null when the upper floors have no wet room.
- **Refusals as expected:** the engine refused exactly the briefs the fixture says it should.
- **Determinism:** two runs gave byte-identical output.
- **Runtime:** time for one brief (all homes) in Node. Machine-specific.

## Plot limits (site findings)

Counted by BF-040 for every returned home on the 4 fixtures with a plot, on every level, from the same plan checks as the validity row.

- **PL-SITE-01, outside the buildable area:** a wall or column goes past the setback line (the strip along each plot edge that must stay open).
- **PL-SITE-02, how much of the plot the house may cover:** the largest floor footprint is a bigger share of the plot than the ground coverage limit allows.
- **PL-SITE-03, how much you are allowed to build in total:** the floor area of every floor at or above the ground, divided by the plot area (FAR), is over the limit.
- **PL-SITE-04, height or floors:** the home is taller, or has more floors, than the limit allows (checked only when the rule is known).
- **Checks skipped (ambiguous):** layouts where two rules could apply to a limit, so that check is skipped until the person chooses; counted apart, not as a broken limit.

Each number counts layouts with at least one such finding, not findings. A limit shows "Not checked" when no rule gives it, two rules could apply, or the rule set is not in this version of Tatva; it never shows 0 for a limit that was not checked. They stay screening warnings in their wording; since BF-042 the v2 and multi-floor engines treat them as hard limits and never return a layout with one; since BF-043 v1 runs through the same filter (`generateHome`).

Homes with a plot limit finding: 0 of 48 (PL-SITE-01 0, PL-SITE-02 0, PL-SITE-03 0, PL-SITE-04 0; checks skipped 0).

| Fixture                 | Floors | Plot area (m²) | Coverage limit used | FAR limit used | Homes   | PL-SITE-01 | PL-SITE-02 | PL-SITE-03 | PL-SITE-04 | With a limit | Checks skipped |
| ----------------------- | ------ | -------------- | ------------------- | -------------- | ------- | ---------- | ---------- | ---------- | ---------- | ------------ | -------------- |
| mf14-site-rectangle     | 2      | 240            | Not checked         | Not checked    | 3       | 0          | 0          | 0          | 0          | 0            | 0              |
| mf15-site-national      | 2      | 216            | 65%                 | 1.8            | 3       | 0          | 0          | 0          | 0          | 0            | 0              |
| mf16-refuse-floor-limit | 3      | 240            | Not checked         | Not checked    | refused | -          | -          | -          | -          | -            | -              |
| mf19-refuse-l-plot      | 2      | 232            | 65%                 | 1.8            | refused | -          | -          | -          | -          | -            | -              |

## Per fixture

| Fixture                    | Floors | Homes   | Valid | Stair valid | Void linked | Walls stacked | Wet stacking     | Scores     | ms     |
| -------------------------- | ------ | ------- | ----- | ----------- | ----------- | ------------- | ---------------- | ---------- | ------ |
| mf01-g1-two-kitchens       | 2      | 3       | 3/3   | 3/3         | 3/3         | 3/3           | 1.00, 1.00, 0.86 | 87, 86, 79 | 172.3  |
| mf02-g1-two-kitchens-large | 2      | 3       | 3/3   | 3/3         | 3/3         | 3/3           | 0.85, 0.46, 0.51 | 81, 69, 64 | 257.2  |
| mf03-g1-one-kitchen        | 2      | 3       | 3/3   | 3/3         | 3/3         | 3/3           | 0.37, 0.59, 0.27 | 64, 64, 61 | 136.5  |
| mf04-g1-one-kitchen-study  | 2      | 3       | 3/3   | 3/3         | 3/3         | 3/3           | 0.20, 0.87, 0.67 | 76, 73, 73 | 178.1  |
| mf05-duplex                | 2      | 3       | 3/3   | 3/3         | 3/3         | 3/3           | 0.24, 0.77, 0.76 | 74, 80, 78 | 143.2  |
| mf06-duplex-open-kitchen   | 2      | 3       | 3/3   | 3/3         | 3/3         | 3/3           | 0.00, 0.83, 0.70 | 68, 75, 72 | 144    |
| mf07-duplex-elders         | 2      | 3       | 3/3   | 3/3         | 3/3         | 3/3           | 0.49, 0.51, 0.25 | 62, 69, 66 | 158    |
| mf08-g1-elders             | 2      | 3       | 3/3   | 3/3         | 3/3         | 3/3           | 0.52, 0.71, 0.24 | 62, 73, 65 | 172.8  |
| mf09-g2                    | 3      | 3       | 3/3   | 3/3         | 3/3         | 3/3           | 0.65, 0.78, 0.61 | 63, 73, 63 | 262.7  |
| mf10-g2-three-kitchens     | 3      | 3       | 3/3   | 3/3         | 3/3         | 3/3           | 0.94, 0.90, 0.85 | 89, 81, 81 | 195.3  |
| mf11-external-two-kitchens | 2      | 3       | 3/3   | 3/3         | 3/3         | 3/3           | 0.93, 0.84, 0.84 | 88, 81, 82 | 173.7  |
| mf12-external-rooms-above  | 2      | 3       | 3/3   | 3/3         | 3/3         | 3/3           | 0.22, 0.21, 0.41 | 63, 60, 76 | 143.9  |
| mf13-either-stair          | 2      | 3       | 3/3   | 3/3         | 3/3         | 3/3           | 0.85, 0.98, 0.91 | 88, 84, 83 | 406082 |
| mf14-site-rectangle        | 2      | 3       | 3/3   | 3/3         | 3/3         | 3/3           | 0.94, 0.98, 1.00 | 86, 88, 81 | 185.6  |
| mf15-site-national         | 2      | 3       | 3/3   | 3/3         | 3/3         | 3/3           | 0.20, 0.65, 0.58 | 76, 75, 72 | 157.2  |
| mf16-refuse-floor-limit    | 3      | refused | -     | -           | -           | -             | -                | -          | 0.2    |
| mf17-refuse-tight          | 2      | refused | -     | -           | -           | -             | -                | -          | 0.2    |
| mf18-refuse-tight-g2       | 3      | refused | -     | -           | -           | -             | -                | -          | 0.1    |
| mf19-refuse-l-plot         | 2      | refused | -     | -           | -           | -             | -                | -          | 0.7    |
| mf20-worst-g2              | 3      | 3       | 3/3   | 3/3         | 3/3         | 3/3           | 0.38, 0.75, 0.56 | 65, 64, 59 | 312.2  |

## Refusals and missing layouts

- **mf07-duplex-elders:** Elders at home: one bedroom moved from the first floor to the ground floor.
- **mf16-refuse-floor-limit:** Your plot's rules allow 2 floors (your number: Your numbers, typed in plot setup). Screening only: confirm with your local authority. Choose up to 2 floors.
- **mf17-refuse-tight:** The stair needs about 9.4 m² on each floor; the ground floor has room for its rooms only without it. Remove a bedroom from the ground floor, or choose a larger plot.
- **mf18-refuse-tight-g2:** The stair needs about 9.4 m² on each floor; the ground floor has room for its rooms only without it. Remove a bedroom from the ground floor, or choose a larger plot.
- **mf19-refuse-l-plot:** Homes on two or three floors need a rectangular buildable area for now. Enter a rectangle inside the buildable area, or choose one floor.
