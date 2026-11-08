# Recognition benchmark: ps1 on recognition-v0

Run 2026-11-08 on darwin arm64, Apple M1, Node v22.22.0. PS-1 wall finder: detectWalls + joinWallEnds (packages/design/src/plan/detect.ts).

Synthetic Tatva-drawn images only: these scores overstate real-world quality (no real plan is in recognition-v0). Wall match: ends within 2% of the longest side, angle within 5 degrees. Runtime is measured, single thread, in a worker.

## Split: dev (46 images, 0 failures)

| Group              | Images | Wall IoU | Mask recall | Wall precision | Wall recall | Wall F1 | Opening recall | Scale error % | Runtime median ms | Runtime max ms |
| ------------------ | ------ | -------- | ----------- | -------------- | ----------- | ------- | -------------- | ------------- | ----------------- | -------------- |
| all                | 46     | 0.401    | 0.420       | 0.055          | 0.132       | 0.078   | 0.000          | n/a           | 30.3              | 536.1          |
| blur               | 15     | 0.392    | 0.420       | 0.052          | 0.112       | 0.071   | 0.000          | n/a           | 37.8              | 117.3          |
| clean_cad          | 16     | 0.724    | 0.751       | 0.103          | 0.257       | 0.147   | 0.000          | n/a           | 29.2              | 536.1          |
| diagonal           | 8      | 0.323    | 0.335       | 0.008          | 0.016       | 0.010   | 0.000          | n/a           | 38.4              | 138.2          |
| dimension_text     | 39     | 0.363    | 0.383       | 0.052          | 0.123       | 0.073   | 0.000          | n/a           | 31.1              | 536.1          |
| hatched            | 5      | 0.000    | 0.000       | 0.000          | 0.000       | 0.000   | 0.000          | n/a           | 31.1              | 45.4           |
| indian_feet_inches | 11     | 0.432    | 0.467       | 0.062          | 0.148       | 0.087   | 0.000          | n/a           | 38.4              | 97.5           |
| low_contrast       | 5      | 0.196    | 0.201       | 0.022          | 0.057       | 0.032   | 0.000          | n/a           | 43.8              | 176.3          |
| noise              | 20     | 0.343    | 0.365       | 0.044          | 0.098       | 0.061   | 0.000          | n/a           | 37.8              | 176.3          |
| outline_walls      | 5      | 0.000    | 0.000       | 0.000          | 0.000       | 0.000   | 0.000          | n/a           | 25.7              | 88.5           |
| photo              | 5      | 0.270    | 0.307       | 0.014          | 0.029       | 0.019   | 0.000          | n/a           | 38.4              | 40.7           |
| room_names         | 26     | 0.403    | 0.424       | 0.060          | 0.146       | 0.085   | 0.000          | n/a           | 31.1              | 536.1          |
| rotated            | 10     | 0.259    | 0.293       | 0.021          | 0.044       | 0.029   | 0.000          | n/a           | 38.4              | 117.3          |
| scan               | 10     | 0.453    | 0.477       | 0.071          | 0.154       | 0.097   | 0.000          | n/a           | 23.4              | 117.3          |
| synthetic          | 46     | 0.401    | 0.420       | 0.055          | 0.132       | 0.078   | 0.000          | n/a           | 30.3              | 536.1          |

## Split: holdout (20 images, 0 failures)

| Group              | Images | Wall IoU | Mask recall | Wall precision | Wall recall | Wall F1 | Opening recall | Scale error % | Runtime median ms | Runtime max ms |
| ------------------ | ------ | -------- | ----------- | -------------- | ----------- | ------- | -------------- | ------------- | ----------------- | -------------- |
| all                | 20     | 0.382    | 0.400       | 0.045          | 0.107       | 0.063   | 0.000          | n/a           | 44.9              | 202.5          |
| blur               | 6      | 0.406    | 0.436       | 0.031          | 0.067       | 0.043   | 0.000          | n/a           | 72.5              | 202.5          |
| clean_cad          | 7      | 0.744    | 0.769       | 0.102          | 0.247       | 0.144   | 0.000          | n/a           | 49.9              | 111.2          |
| diagonal           | 4      | 0.512    | 0.528       | 0.036          | 0.067       | 0.047   | 0.000          | n/a           | 40.2              | 111.2          |
| dimension_text     | 17     | 0.365    | 0.383       | 0.037          | 0.085       | 0.051   | 0.000          | n/a           | 50.2              | 202.5          |
| hatched            | 2      | 0.000    | 0.000       | 0.000          | 0.000       | 0.000   | 0.000          | n/a           | 15.7              | 31.7           |
| indian_feet_inches | 5      | 0.581    | 0.614       | 0.074          | 0.166       | 0.101   | 0.000          | n/a           | 62.5              | 202.5          |
| low_contrast       | 2      | 0.000    | 0.000       | 0.000          | 0.000       | 0.000   | 0.000          | n/a           | 10.0              | 12.1           |
| noise              | 8      | 0.305    | 0.327       | 0.023          | 0.050       | 0.032   | 0.000          | n/a           | 54.4              | 202.5          |
| outline_walls      | 3      | 0.002    | 0.002       | 0.000          | 0.000       | 0.000   | 0.000          | n/a           | 28.8              | 50.2           |
| photo              | 2      | 0.347    | 0.384       | 0.060          | 0.121       | 0.080   | 0.000          | n/a           | 44.9              | 202.5          |
| room_names         | 12     | 0.470    | 0.490       | 0.048          | 0.112       | 0.067   | 0.000          | n/a           | 49.9              | 158.4          |
| rotated            | 4      | 0.303    | 0.336       | 0.039          | 0.080       | 0.052   | 0.000          | n/a           | 157.5             | 202.5          |
| scan               | 4      | 0.436    | 0.462       | 0.017          | 0.040       | 0.024   | 0.000          | n/a           | 72.5              | 158.4          |
| synthetic          | 20     | 0.382    | 0.400       | 0.045          | 0.107       | 0.063   | 0.000          | n/a           | 44.9              | 202.5          |

## Problems

None.
