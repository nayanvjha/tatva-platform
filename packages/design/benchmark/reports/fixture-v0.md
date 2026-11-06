# Benchmark report: fixture-v0

Fixture rooms are synthetic (fixture-v0, synthetic, not bench-v1). They prove the harness; they are not a baseline, and no target may be set from them (24/06 §7).

| Run item      | Value                     |
| ------------- | ------------------------- |
| Fixture set   | fixture-v0                |
| Engine        | tatva-design-validator-2  |
| Rules version | rules-2026.11-v2          |
| Layout method | rule_based_layout_v1      |
| Run date      | 2026-11-06T00:00:00.000Z  |
| Editability   | DXF level 1, glTF level 2 |

## Summary

| Measure                                                                                       | Value                |
| --------------------------------------------------------------------------------------------- | -------------------- |
| Fixtures (with a candidate)                                                                   | 12 (12)              |
| Dimensional error, all stated dimensions, median / p95 mm (n)                                 | 0 / 3600 (115)       |
| Of which room and openings, median / p95 mm (n)                                               | 0 / 0 (84)           |
| Of which placement distance from the engineering reference, median / p95 mm (n)               | 2730.6 / 3803 (31)   |
| Geometry validity (zero H1 findings)                                                          | 100%                 |
| Collisions (H2, H3) per output                                                                | 0                    |
| Clearance and other rule findings per output: regulation / guideline / assumption / geometric | 0.167 / 0 / 0.75 / 0 |
| Circulation failures (H5) per output                                                          | 0.917                |
| Provenance coverage (findings with a source)                                                  | 100%                 |
| Defect score (PROPOSED weights), mean per output / total                                      | 5 / 60               |
| Defects by class S1 / S2 / S3 / S4                                                            | 2 / 0 / 20 / 0       |
| Time to first valid design, median / max ms (measured, not pinned)                            | 115 / 329            |

The defect score is reported beside the dimensional error and never added to it (24/06 §5).

## Per fixture

| Fixture                       | Task    | Candidate      | Dim. error median / p95 mm | Geometry valid | Collisions | Clearance reg / guide / assump / geom | Circulation | Provenance | Defect score | Missing brief items | Time ms |
| ----------------------------- | ------- | -------------- | -------------------------- | -------------- | ---------- | ------------------------------------- | ----------- | ---------- | ------------ | ------------------- | ------- |
| fx-01-small-bedroom           | T1      | bed_long_wall  | 0 / 1559                   | yes            | 0          | 1 / 0 / 2 / 0                         | 1           | 100%       | 16           | desk                | 118     |
| fx-02-small-bedroom-east-door | T1      | bed_long_wall  | 0 / 152.1                  | yes            | 0          | 1 / 0 / 2 / 0                         | 1           | 100%       | 16           | none                | 104     |
| fx-03-l-living-corner-column  | T4      | sofa_long_wall | 0 / 3803                   | yes            | 0          | 0 / 0 / 0 / 0                         | 1           | 100%       | 2            | none                | 329     |
| fx-04-l-bedroom-corner-column | T4      | bed_long_wall  | 0 / 3023.3                 | yes            | 0          | 0 / 0 / 0 / 0                         | 0           | n/a        | 0            | none                | 68      |
| fx-05-living-columns-beam-x   | T5      | sofa_long_wall | 0 / 4124.6                 | yes            | 0          | 0 / 0 / 0 / 0                         | 1           | 100%       | 2            | none                | 223     |
| fx-06-living-columns-beam-y   | T5      | sofa_long_wall | 0 / 3600                   | yes            | 0          | 0 / 0 / 0 / 0                         | 1           | 100%       | 2            | none                | 127     |
| fx-07-conflicting-brief       | T9      | bed_long_wall  | 0 / 2730.6                 | yes            | 0          | 0 / 0 / 2 / 0                         | 2           | 100%       | 8            | desk                | 50      |
| fx-08-estimated-width         | T10     | bed_long_wall  | 0 / 2535.9                 | yes            | 0          | 0 / 0 / 2 / 0                         | 1           | 100%       | 6            | none                | 122     |
| fx-09-sketch-living           | T10     | sofa_long_wall | 25 / 3750                  | yes            | 0          | 0 / 0 / 0 / 0                         | 1           | 100%       | 2            | none                | 167     |
| fx-10-master-bedroom          | general | bed_long_wall  | 0 / 3175.5                 | yes            | 0          | 0 / 0 / 0 / 0                         | 0           | n/a        | 0            | none                | 38      |
| fx-11-living                  | general | sofa_long_wall | 0 / 3800                   | yes            | 0          | 0 / 0 / 0 / 0                         | 1           | 100%       | 2            | none                | 112     |
| fx-12-kids-bedroom            | general | bed_long_wall  | 0 / 2779.1                 | yes            | 0          | 0 / 0 / 1 / 0                         | 1           | 100%       | 4            | desk                | 51      |

## Severity classes (PROPOSED)

Weights S1 10, S2 5, S3 2, S4 1. Source: TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE/06 §5 examples, mapped by Tatva; D-TB-88. To be agreed with two practising professionals before bench-v1.

| Rule    | Applies to | Class | Why                                  |
| ------- | ---------- | ----- | ------------------------------------ |
| RM-01   | any        | S1    | Room below the code minimum          |
| RM-02   | any        | S1    | Kitchen below the code minimum       |
| RM-04   | any        | S1    | Bathroom below the code minimum      |
| CEIL-01 | any        | S1    | Ceiling height below the code        |
| H5-PATH | door       | S1    | The way in from a door is blocked    |
| GEO-01  | any        | S2    | Furniture crosses a wall             |
| GEO-02  | any        | S2    | An opening runs off its wall         |
| GEO-03  | any        | S2    | Furniture in a notch or column       |
| OPN-03  | any        | S2    | An opening on a removed wall         |
| COL-01  | any        | S2    | Two pieces share space               |
| OPN-01  | any        | S2    | A door cannot open                   |
| BEAM-01 | any        | S2    | A piece does not fit under a beam    |
| CEIL-02 | any        | S2    | The ceiling cannot be built as drawn |
| CEIL-03 | any        | S2    | The ceiling curve leaves its band    |
| H5-PATH | object     | S3    | A piece cannot be reached            |
| BED-01  | any        | S3    | Bed side access below guideline      |
| BED-02  | any        | S3    | Foot of bed below guideline          |
| WRD-01  | any        | S3    | Wardrobe door zone short             |
| WRD-02  | any        | S3    | Drawer standing zone short           |
| WRD-03  | any        | S3    | Sliding wardrobe zone short          |
| LIV-01  | any        | S3    | Sofa to table gap short              |
| OPN-02  | any        | S3    | A piece blocks a window              |
| SRV-01  | any        | S3    | A service point is covered           |
| CEIL-04 | any        | S3    | A beam shows below the ceiling       |

## Not scored

- Requirement satisfaction: not scored, needs reviewer.
- Conflict detection: not scored, needs reviewer.
- Code-check precision: not scored, needs reviewer.
- Code-check recall: not scored, needs reviewer.
- Quantity accuracy: not scored, needs reviewer.
- Budget deviation: not scored, needs reviewer.
- Visual quality: not scored, needs reviewer.
- Multi-view consistency: not scored, needs reviewer.
