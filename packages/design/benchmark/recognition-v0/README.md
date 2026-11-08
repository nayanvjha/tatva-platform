# recognition-v0: floor-plan recognition benchmark (DS-022)

A fixed set of plan images with exact labels, used to measure any floor-plan recogniser (the
PS-1 wall finder today, DS-023 to DS-026 later). Decisions D-DS-075 to D-DS-077 in
`docs/decision-log.md`.

## What the set is

- **66 images, all Tatva-drawn and synthetic** (`licence.kind: tatva_drawn`). 18 layouts come
  from `generatePlans` (6 briefs, 3 variants each) and 4 are hand-written layouts with diagonal
  walls. Each layout is drawn three times with different drawing profiles: `clean`, `clean_dims`,
  `outline`, `hatched`, `scan`, `scan_rotated`, `low_contrast`, `photo`, `feet_inches`.
- **Real images: 0.** The target is 20 or more founder-supplied plans with written rights. Until
  they exist, scores here overstate real-world quality.
- **Splits:** 46 `dev` (may be looked at while tuning) and 20 `holdout` (scored only in records,
  never tuned on). The split of each image is in `MANIFEST.json`.
- **Images are not stored.** Each image is drawn from its frozen layout (`layouts/*.json`), its
  profile and its seed by `src/plan/recognition-bench/render.ts`. The label records the SHA-256 of
  the drawn grey pixels (`hash_of: grey_pixels`), and `manifest.test.ts` redraws every image and
  checks the hash. Writing all 66 as PNG takes about 20 MB (measured 8 Nov 2026), so PNGs are only
  written on request into the git-ignored `png/` folder. The committed set is about 0.7 MB.
- **Labels** (`labels/<id>.json`, format `recognition-label-1`): walls as centre-line segments in
  pixels with thickness (a wall is a maximal straight run: it continues through openings and
  T-junctions), openings with kind, wall index, centre and width, printed dimension strings with
  their box and value in mm, the true scale in mm per pixel, and tags.

## How to run

```sh
pnpm --filter @tatva/design bench:recognition            # PS-1 finder on both splits
node packages/design/scripts/recognition-benchmark.mjs run --recogniser ps1 --split holdout
pnpm --filter @tatva/design bench:recognition:generate   # rebuild layouts, labels, manifest
node packages/design/scripts/recognition-benchmark.mjs generate --png   # also write PNGs to look at
```

Reports go to `packages/design/benchmark/reports/recognition-<recogniser>-<date>.json` and `.md`.
The runner is not part of `pnpm check`; `manifest.test.ts` and `baseline.test.ts` are.

Regenerating changes nothing unless the drawing code or the layouts changed. If the drawing code
changes, every hash changes: regenerate, rerun the baseline, and record why.

## The licence rule

Every image must have a licence row with `commercial_use: true`, a URL or a rights note, and the
date it was read. The label validator refuses anything else. Never add:

- a member upload, in any form;
- an image found on the web or on a listing site;
- an image from a research-only or non-commercial dataset (CubiCasa5K, RPLAN, Structured3D and
  similar), unless the rights holder has given Tatva written permission;
- anything bought, or anything behind terms Tatva has not accepted through the founder.

## How to add an image

1. **Founder-supplied plan:** fill in `RIGHTS-TEMPLATE.md` for it first. Mask names, phone
   numbers, addresses and plot or survey numbers. Keep the file outside the repository in
   `TATVA-DOCS/32-AI-DESIGN-STUDIO/research/recognition-benchmark/` unless the founder agrees in
   writing to commit it.
2. **Licensed image:** only if its licence page allows commercial use and storage; record the URL
   and the date read.
3. Write `labels/<id>.json` by hand in the label format (`kind: founder_supplied` or `licensed`,
   `hash_of: file_bytes`, the SHA-256 of the file), and add a manifest row with its split (keep
   about 30% holdout) and no `draw` field.
4. Run the design tests. The runner needs a small extension to read stored files (PNG decoding is
   not built yet; see the DS-022 record).
