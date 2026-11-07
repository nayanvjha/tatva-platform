import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SERVER_EVENT_NAMES } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';

/**
 * P15 7.8 T06 (P15.1-4): every server event in the registry has at least one emitter. A static
 * scan (D-P15-18): the event name as a quoted literal in non-test source of the API (including its
 * CLI) or the worker, next to a write. `ServerEventsService.write` checks the name and props at
 * run time, and each new emitter has its own e2e assertion (analytics-events.e2e.test.ts and the
 * module suites), so the scan only has to prove that nothing registered is silent.
 */
const ROOTS = [join(__dirname, '..', 'src'), join(__dirname, '..', '..', 'worker', 'src')];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return sources(path);
    return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
  });
}

/** Events with no emitter, each with its REVIEW row. Empty at 7.8. */
const NO_EMITTER_YET: Record<string, string> = {
  // Registered in community Phase 1 so the hot file is touched once (D-TC-36); each gains its
  // emitter, and leaves this list, in the phase that builds it.
  studio_post_moderated: 'D-TC-36 (community Phase 7E, post moderation)',
  studio_notification_batched: 'D-TC-36 (community Phase 8, notifications)',
  // Project record PR-1: registered in PR1.1 (contracts first); the API emits them from PR1.2.
  // `project_cancelled` is not listed: the J-10 deletion step already names it (a project event
  // kind), so this text check finds it; PR1.2 adds its analytics emitter.
  project_created: 'D-PR1-04 (PR1.2, project record API)',
  estimate_sent: 'D-PR1-04 (PR1.2, project record API)',
  estimate_accepted: 'D-PR1-04 (PR1.2, project record API)',
  estimate_declined: 'D-PR1-04 (PR1.2, project record API)',
  estimate_change_sent: 'D-PR1-04 (PR1.2, project record API)',
};

describe('server event emitters (P15.1-4)', () => {
  const text = ROOTS.flatMap(sources)
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n');

  it('finds an emitter for every registered server event', () => {
    const silent = SERVER_EVENT_NAMES.filter(
      (name) => !NO_EMITTER_YET[name] && !new RegExp(`['"\`]${name}['"\`]`).test(text),
    );
    expect(silent).toEqual([]);
  });

  it('lists nothing as silent that now has an emitter', () => {
    for (const name of Object.keys(NO_EMITTER_YET)) {
      expect(new RegExp(`['"\`]${name}['"\`]`).test(text), name).toBe(false);
    }
  });
});
