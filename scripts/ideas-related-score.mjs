// MB-5-T14 scoring for the related-ideas rating round (21/12 section 6.3). Pure functions plus a CLI.
// Each pair is rated 0 (not relevant), 1 (partly), 2 (relevant) by two raters.
// Relevance for precision: the mean of the two scores is at least 1 (D-MB5-09). Gain for nDCG: the mean score.
// Run: node scripts/ideas-related-score.mjs pairs.csv rater-A.csv rater-B.csv > REPORT-numbers.json
import { readFileSync } from 'node:fs';

/** Parses a small CSV with a header row; no quoted commas are used in these files. */
export function parseCsv(text) {
  const [head, ...rows] = text.trim().split(/\r?\n/);
  const cols = head.split(',');
  return rows
    .filter(Boolean)
    .map((r) => Object.fromEntries(r.split(',').map((v, i) => [cols[i], v])));
}

export function precisionAt(relevant, k) {
  const top = relevant.slice(0, k);
  if (top.length === 0) return 0;
  return top.filter(Boolean).length / k;
}

export function ndcgAt(gains, k) {
  const dcg = (g) => g.slice(0, k).reduce((s, x, i) => s + (2 ** x - 1) / Math.log2(i + 2), 0);
  const ideal = dcg([...gains].sort((a, b) => b - a));
  return ideal === 0 ? 0 : dcg(gains) / ideal;
}

/** Unweighted Cohen's kappa over the categories 0, 1, 2. */
export function cohensKappa(a, b) {
  const n = a.length;
  if (n === 0) return null;
  const cats = [0, 1, 2];
  const po = a.filter((x, i) => x === b[i]).length / n;
  const pe = cats.reduce(
    (s, c) => s + (a.filter((x) => x === c).length / n) * (b.filter((x) => x === c).length / n),
    0,
  );
  return pe === 1 ? 1 : (po - pe) / (1 - pe);
}

export function score(pairs, ratingsA, ratingsB) {
  const key = (r) => `${r.seed_id}|${r.related_id}`;
  const a = new Map(ratingsA.map((r) => [key(r), Number(r.score)]));
  const b = new Map(ratingsB.map((r) => [key(r), Number(r.score)]));
  const bySeed = new Map();
  const both = { a: [], b: [] };
  const perTier = new Map();
  for (const p of pairs) {
    const sa = a.get(key(p));
    const sb = b.get(key(p));
    if (![0, 1, 2].includes(sa) || ![0, 1, 2].includes(sb))
      throw new Error(`missing or invalid score for ${key(p)}`);
    both.a.push(sa);
    both.b.push(sb);
    const mean = (sa + sb) / 2;
    const list = bySeed.get(p.seed_id) ?? [];
    list.push({ rank: Number(p.rank), mean });
    bySeed.set(p.seed_id, list);
    const t = perTier.get(p.tier) ?? [];
    t.push(mean >= 1);
    perTier.set(p.tier, t);
  }
  const seeds = [...bySeed.values()].map((l) => l.sort((x, y) => x.rank - y.rank));
  const avg = (f) => seeds.reduce((s, l) => s + f(l), 0) / seeds.length;
  const within1 = both.a.filter((x, i) => Math.abs(x - both.b[i]) <= 1).length / both.a.length;
  const exact = both.a.filter((x, i) => x === both.b[i]).length / both.a.length;
  const round = (x) => (x === null ? null : Math.round(x * 1000) / 1000);
  return {
    seeds: seeds.length,
    pairs: pairs.length,
    precision_at_5: round(
      avg((l) =>
        precisionAt(
          l.map((x) => x.mean >= 1),
          5,
        ),
      ),
    ),
    precision_at_10: round(
      avg((l) =>
        precisionAt(
          l.map((x) => x.mean >= 1),
          10,
        ),
      ),
    ),
    precision_at_20: round(
      avg((l) =>
        precisionAt(
          l.map((x) => x.mean >= 1),
          20,
        ),
      ),
    ),
    ndcg_at_10: round(
      avg((l) =>
        ndcgAt(
          l.map((x) => x.mean),
          10,
        ),
      ),
    ),
    per_tier_precision: Object.fromEntries(
      [...perTier].sort().map(([t, v]) => [t, round(v.filter(Boolean).length / v.length)]),
    ),
    agreement_within_one: round(within1),
    agreement_exact: round(exact),
    cohens_kappa: round(cohensKappa(both.a, both.b)),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [pairsPath, aPath, bPath] = process.argv.slice(2);
  const load = (p) => parseCsv(readFileSync(p, 'utf8'));
  console.log(JSON.stringify(score(load(pairsPath), load(aPath), load(bPath)), null, 2));
}
