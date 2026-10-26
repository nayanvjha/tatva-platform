// MB-5-T13 search evaluation runner. Runs the frozen set apps/api/test/ideas/eval/search-v1.json against
// an API and writes the first 20 result ids per query, the recognised chips, the zero-result rate and
// the chip recognition rate. Human relevance scoring of the captured ids is a separate, manual step.
// Run: node scripts/ideas-eval.mjs <baseUrl ending /api/v1> <outFile.json>
import { readFileSync, writeFileSync } from 'node:fs';

const [base, out] = process.argv.slice(2);
if (!base || !out) {
  console.error('usage: node scripts/ideas-eval.mjs <baseUrl> <outFile.json>');
  process.exit(2);
}
const set = JSON.parse(readFileSync('apps/api/test/ideas/eval/search-v1.json', 'utf8'));
const results = [];
for (const q of set.queries) {
  const res = await fetch(`${base}/ideas/search`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ q: q.q, limit: 20 }),
  });
  const body = await res.json();
  const got = (body.meta?.interpreted ?? []).map((c) => `${c.kind}:${c.slug}`).sort();
  const want = q.expected_chips.map((c) => `${c.kind}:${c.slug}`).sort();
  results.push({
    id: q.id,
    category: q.category,
    status: res.status,
    result_count: body.meta?.result_count ?? null,
    ids: (body.data ?? []).map((i) => i.id),
    chips: got,
    chips_as_expected: JSON.stringify(got) === JSON.stringify(want),
  });
}
const zero = results.filter((r) => r.result_count === 0).length;
const ok = results.filter((r) => r.chips_as_expected).length;
const summary = {
  set: set.set,
  base,
  run_at: new Date().toISOString(),
  queries: results.length,
  zero_result_rate: Math.round((zero / results.length) * 1000) / 1000,
  chip_recognition_rate: Math.round((ok / results.length) * 1000) / 1000,
  by_category: Object.fromEntries(
    [...new Set(results.map((r) => r.category))].map((c) => {
      const rs = results.filter((r) => r.category === c);
      return [
        c,
        {
          zero_results: rs.filter((r) => r.result_count === 0).length,
          chips_ok: rs.filter((r) => r.chips_as_expected).length,
        },
      ];
    }),
  ),
  human_relevance: 'PENDING',
};
writeFileSync(out, `${JSON.stringify({ summary, results }, null, 2)}\n`);
console.log(JSON.stringify(summary));
