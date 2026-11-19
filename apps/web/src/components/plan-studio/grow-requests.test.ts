import type { PlanBrief, PlanScene } from '@tatva/contracts';
import { DEFAULT_BRIEF, generateHome, readEdit } from '@tatva/design';
import { describe, expect, it } from 'vitest';
import { buildPreview } from './conversation/workspace-edits';
import { EXAMPLE_BRIEFS } from './examples';

/**
 * BF-073 measurement (the session's ask): how often "make the <room> N ft bigger" can be applied
 * on generated homes, before BF-073 (a measured length holds the change with Apply off) and after
 * (the person ticks "Yes, change the length I gave"). The homes are the three example homes and
 * the Playwright walks' home ("A 3 bedroom house on a 40 by 50 feet plot, east facing"). Every
 * request goes the way a typed one does: the rule reader, then `buildPreview` (BF-071's checks).
 */

const FT = 304.8;
const ft = (n: number) => Math.round((n * FT) / 50) * 50;
const E2E_BRIEF: PlanBrief = {
  ...DEFAULT_BRIEF,
  home: 'independent_house',
  plot_width_mm: ft(40),
  plot_depth_mm: ft(50),
  facing: 'east',
  bedrooms: 3,
};

function homes(): { id: string; scene: PlanScene }[] {
  const out: { id: string; scene: PlanScene }[] = [];
  for (const [id, brief] of [
    ...EXAMPLE_BRIEFS.map((e) => [e.id, e.brief] as const),
    ['e2e-3bhk-40x50-east', E2E_BRIEF] as const,
  ]) {
    const r = generateHome(brief, null);
    if (r.ok && r.options[0]) out.push({ id, scene: r.options[0].scene });
  }
  return out;
}

type Outcome = 'applies' | 'measured' | 'lock' | 'new_issue' | 'refused' | 'question';

function outcome(scene: PlanScene, words: string, confirm: boolean): Outcome {
  const edit = { plan: scene, units: 'imperial' as const, locks: [] };
  const read = readEdit(words, edit);
  if (read.result.kind === 'question') return 'question';
  if (read.result.kind !== 'commands') return 'refused';
  const built = buildPreview(
    read.result.commands,
    scene,
    words,
    { selection: [], level_id: null, units: 'imperial', locks: [], confirm_measured: confirm },
    read.result.summary,
  );
  if (!built.ok) return built.reply.kind === 'question' ? 'question' : 'refused';
  const p = built.preview;
  if (!p.blocked) return p.commands.length ? 'applies' : 'refused';
  const why = p.why;
  return why === 'measured_length' ? 'measured' : why === 'lock' ? 'lock' : 'new_issue';
}

describe('grow requests on generated homes (BF-073 measurement)', () => {
  // Generates several whole homes and reads 72 edits: slow on a loaded machine, so 120 s.
  it(
    'counts how many apply before and after the measured-length confirmation',
    { timeout: 120_000 },
    () => {
      const all = homes();
      expect(all.length).toBeGreaterThanOrEqual(3);
      const tally = {
        requests: 0,
        before: {} as Record<string, number>,
        after: {} as Record<string, number>,
      };
      for (const { scene } of all)
        for (const room of scene.rooms) {
          if (!room.name || /passage|corridor|stair|porch|parking|balcony/i.test(room.name))
            continue;
          for (const n of [1, 2]) {
            const words = `make the ${room.name.toLowerCase()} ${n} ft bigger`;
            tally.requests += 1;
            const b = outcome(scene, words, false);
            const a = outcome(scene, words, true);
            tally.before[b] = (tally.before[b] ?? 0) + 1;
            tally.after[a] = (tally.after[a] ?? 0) + 1;
          }
        }
      // Printed for the record (records/BF-073.md); the counts are measured, not estimated.
      // eslint-disable-next-line no-console -- the measured counts are copied into the record
      console.info(
        `BF-073 grow requests: ${JSON.stringify({ homes: all.map((h) => h.id), ...tally })}`,
      );
      expect(tally.requests).toBeGreaterThan(0);
      // Confirming never makes a request fail that applied before, and clears every measured hold.
      expect(tally.after.applies ?? 0).toBeGreaterThanOrEqual(tally.before.applies ?? 0);
      expect(tally.after.measured ?? 0).toBe(0);
    },
  );
});
