import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { query } from './db';
import { PHONES, must, signInBrowser } from './helpers';

/**
 * W0.07 flow 2, plan save and restore: the signed-in browser saves the benchmark home
 * (packages/design/src/plan/fixtures/benchmark-home.json) to the account, saves a change, restores
 * version 1, and reads the plan back. Each step is checked in home_plan_versions as well as in the
 * second read: restore makes a new version with the first version's scene and nothing is deleted.
 */
const BENCHMARK = JSON.parse(
  readFileSync(
    join(__dirname, '../../../../packages/design/src/plan/fixtures/benchmark-home.json'),
    'utf8',
  ),
) as { name: string };

interface Plan {
  id: string;
  current_version: number;
  scene: { name: string };
}

test('saves a plan, saves a change, restores version 1 and reads it back', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'real-api', 'desktop only');
  await signInBrowser(page, PHONES.plan, 'Plan Owner');

  const created = await must<Plan>(page, 201, 'POST', '/plans', { scene: BENCHMARK });
  expect(created.current_version).toBe(1);
  const renamed = { ...BENCHMARK, name: 'Benchmark home, second idea' };
  const saved = await must<Plan>(page, 200, 'PUT', `/plans/${created.id}`, {
    base_version: 1,
    scene: renamed,
    kind: 'save',
  });
  expect(saved.current_version).toBe(2);
  expect(saved.scene.name).toBe(renamed.name);

  const restored = await must<Plan>(page, 201, 'POST', `/plans/${created.id}/versions/1/restore`, {
    base_version: 2,
  });
  expect(restored.current_version).toBe(3);

  // Second read: the plan as stored, and its history.
  const read = await must<Plan>(page, 200, 'GET', `/plans/${created.id}`);
  expect(read.current_version).toBe(3);
  expect(read.scene.name).toBe(BENCHMARK.name);
  const versions = await query<{ version: number; restored_from: number | null; name: string }>(
    `SELECT version, restored_from, scene->>'name' AS name FROM home_plan_versions
      WHERE plan_id = $1 ORDER BY version`,
    [created.id],
  );
  expect(versions).toEqual([
    { version: 1, restored_from: null, name: BENCHMARK.name },
    { version: 2, restored_from: null, name: renamed.name },
    { version: 3, restored_from: 1, name: BENCHMARK.name },
  ]);
});
