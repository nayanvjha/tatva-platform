# Site rule data (DS-018)

Rule rows the plot screening reads. Values are data shipped with the engine, never member input,
and never read or chosen by a model.

## What is here

- `types.ts`: the row shape, DS-017's row schema (`research/DS-017-rule-table-proposal.json`,
  proposal 1) as a TypeScript type.
- `national-mbbl-2016.ts`: the national guidance layer, Model Building Bye-Laws 2016 (MoHUA,
  TCPO). 62 rows, all `VERIFIED` by DS-017 on 8 Nov 2026. Advisory: a state code, Master Plan or
  Zonal Plan prevails. Findings that use it have basis `guideline` and say "national guidance,
  not your local rule".
- `index.ts`: `SITE_RULES_VERSION`, the national rule set, and `CITY_RULE_SETS` (empty: SD-03,
  the first city, is not decided, so no city row is verified).

## Adding a city

1. A DS-017-style research run (part B) writes rows for the city with `verification` set to
   `VERIFIED`, `SECONDARY` or `UNVERIFIED`. Only `VERIFIED` rows may be encoded.
2. Copy the rows with the script the national file was made with (in DS-018's session scratchpad,
   `gen-site-rules.py`: it reads the proposal JSON, keeps `VERIFIED` rows only, and writes the
   fields as written, never rewritten), then run Prettier on the new file.
3. Add a `SiteRuleSetData` entry with `kind: 'city'` to `CITY_RULE_SETS`, and raise
   `SITE_RULES_VERSION` (format `site-rules-YYYY.MM-vN`). Plans that chose the older version get
   PL-SITE-06.
4. List the `SECONDARY` and `UNVERIFIED` rows you skipped in the prompt's record.
5. `site-rules.test.ts` checks every row has a URL, a read date, a clause and a re-read date, and
   that only `VERIFIED` rows are present.

## Review cadence

Each row has `review_due` (DS-017 study section 10, estimates): national rows half-yearly,
Haryana rows quarterly once encoded. `ruleSetIsDue` (in `../site.ts`) tells the setup screen when
a rule set's earliest `review_due` has passed. A named owner re-reads the sources; the founder
has not named one yet.
