# Geometry benchmark 2026-12-12 (AHS-P10.1)

Executor manifold manifold-3d@4.0.0+wasm.9d749c9e04e6+runner.1 (manifold-3d 4.0.0), compiler parts-compiler@1, darwin arm64, Node v22.22.0.
Every threshold is proposed, not adopted (D-AHS-10 open). Sculta arm: not run: D-AHS-02 recorded Manifold, not Sculta.
GLB hashes and executor times are machine-specific: G-10 is checked run to run on the machine that ran it; times are for trend only, never a gate.

Rows: 378; pass 340, fail 0, not applicable 38.

| Set       | Fixture                              | Fails | Worst G-03 (mm) | G-05 (relative) | Executor ms |
| --------- | ------------------------------------ | ----- | --------------- | --------------- | ----------- |
| doc11     | a_box_1234x679x42                    | 0     | 0               | 0               | 180         |
| doc11     | b_box_minus_cyl_32                   | 0     | 0               | 1.33e-16        | 190         |
| doc11     | b_box_minus_cyl_128                  | 0     | 0               | 0               | 192         |
| doc11     | c_table_1200x600x750                 | 0     | 0               | 0               | 179         |
| doc11     | d_cabinet_3_drawers                  | 0     | 0               | 0               | 186         |
| doc11     | e_wall_openings                      | 0     | 0               | 0               | 186         |
| doc11     | e_wall_openings_flush                | 0     | 0               | 0               | 185         |
| doc11     | f_repeat_100_cuts                    | 0     | 0               | 2.14e-16        | 337         |
| chiral    | rt1_box_1234x679x42                  | 0     | 0               | 0               | 182         |
| chiral    | rt2_chiral_desk_left_return          | 0     | 0               | 0               | 180         |
| chiral    | rt5_drawer_front_proud_18            | 0     | 0               | 0               | 182         |
| chiral    | desk_at_1_left_return_right_pedestal | 0     | 0               | 1.63e-16        | 189         |
| reference | base_600                             | 0     | 0               | 0               | 180         |
| reference | chair_460x420x450                    | 0     | 0               | 0               | 180         |
| reference | coffee_table_1                       | 0     | 0               | 0               | 181         |
| reference | desk_1400x700_left_return            | 0     | 0               | 2.55e-16        | 183         |
| reference | desk_right_pedestal_rot270_elev450   | 0     | 0               | 0               | 187         |
| reference | shelf_900x300x1800                   | 0     | 0               | 0               | 184         |
| reference | storage_900x450x1200_drawers_3       | 0     | 0               | 0               | 190         |
| reference | table_1200x600x750                   | 0     | 0               | 0               | 180         |
| reference | table_rot90                          | 0     | 0               | 0               | 183         |
| reference | wardrobe_2400_3_sections             | 0     | 0               | 0               | 183         |

## Negative controls

- mirror x desk_1400x700_left_return: caught (4 chiral misses, 8 in all).
- mirror y desk_1400x700_left_return: caught (4 chiral misses, 10 in all).
- mirror x desk_right_pedestal_rot270_elev450: caught (10 chiral misses, 14 in all).
- mirror y desk_right_pedestal_rot270_elev450: caught (8 chiral misses, 8 in all).
- offset +1 mm table_1200x600x750: caught (worst face 1 mm against 0.01 mm).
- floating leg and sunk block: caught (failed G-06, G-08).
