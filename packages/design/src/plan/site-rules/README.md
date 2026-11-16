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
- `gurugram-hbc-2017.ts`: Gurugram (BF-197, SD-03 option A), 24 rows read on 16 Nov 2026 in the
  Haryana Building Code 2017 consolidated to 13.08.2026 (TCP Haryana), residential plots outside
  core areas. All `VERIFIED`, statutory. No side setback or floor count row (none in the table).
- `index.ts`: `SITE_RULES_VERSION`, the national rule set, `GURUGRAM_RULE_SET`, `CITY_RULE_SETS`
  and the alias table ("Gurugram", "Gurgaon").

## Adding a city

1. A DS-017-style research run (part B) writes rows for the city with `verification` set to
   `VERIFIED`, `SECONDARY` or `UNVERIFIED`. Only `VERIFIED` rows may be encoded.
2. Copy the rows with the script the national file was made with (in DS-018's session scratchpad,
   `gen-site-rules.py`: it reads the proposal JSON, keeps `VERIFIED` rows only, and writes the
   fields as written, never rewritten), then run Prettier on the new file.
3. Add a `SiteRuleSetData` entry with `kind: 'city'` to `CITY_RULE_SETS`. Raise
   `SITE_RULES_VERSION` (format `site-rules-YYYY.MM-vN`) only when a row a plan could already have
   chosen changes; plans that chose the older version get PL-SITE-06. A new city alone does not
   raise it (D-BF-1974). Rows may also be written by hand from the official text, as BF-197 did
   for Gurugram, with a test that types the printed table a second time.
4. List the `SECONDARY` and `UNVERIFIED` rows you skipped in the prompt's record.
5. Add the city's aliases to `CITY_RULE_SET_ALIASES` in `index.ts` (BF-121, D-BF-1211), for
   example "Gurugram" and "Gurgaon" for one set. A typed city picks a set only when, after
   `normaliseCityName` (lower case, letters and digits, single spaces), it equals one alias
   exactly: no fuzzy or partial guess. An alias may name one set only; the alias test in
   `conversation/city.test.ts` fails if two sets share an alias or an alias names a set that is
   not shipped. Room minimums for the city go in `CITY_ROOM_OVERRIDES` (`../india/rooms.ts`),
   also from `VERIFIED` rows only; until then the checks name the Haryana Building Code 2017.
6. `site-rules.test.ts` checks every row has a URL, a read date, a clause and a re-read date, and
   that only `VERIFIED` rows are present.

## Review cadence

Each row has `review_due` (DS-017 study section 10, estimates): national rows half-yearly,
Haryana rows quarterly once encoded. `ruleSetIsDue` (in `../site.ts`) tells the setup screen when
a rule set's earliest `review_due` has passed. A named owner re-reads the sources; the founder
has not named one yet.
