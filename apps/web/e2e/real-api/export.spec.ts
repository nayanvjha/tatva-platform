import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { query } from './db';
import { PHONES, must, signInBrowser } from './helpers';

/**
 * W0.07 flow 5, export (DS-063, J-39): the signed-in browser asks for the drawing sheets of the
 * benchmark home and the real worker makes them. Decision recorded for the spec: the worker runs as
 * a process of the stack (stack.ts), not inline, so this is the job as deployed. The file is
 * checked in plan_exports and files, in the private bucket, and as the downloaded PDF.
 */
const BENCHMARK = JSON.parse(
  readFileSync(
    join(__dirname, '../../../../packages/design/src/plan/fixtures/benchmark-home.json'),
    'utf8',
  ),
) as { name: string };

interface Export {
  id: string;
  status: string;
  stage: string;
  url: string | null;
  file_name: string;
}

test('drawing sheets are made by the worker and download as a PDF', async ({ page }, info) => {
  test.skip(info.project.name !== 'real-api', 'desktop only');
  test.setTimeout(120_000);
  await signInBrowser(page, PHONES.export, 'Export Owner');
  const plan = await must<{ id: string }>(page, 201, 'POST', '/plans', { scene: BENCHMARK });
  const started = await must<Export>(page, 201, 'POST', `/plans/${plan.id}/exports/sheets`, {
    paper: 'A3',
    schedules: { doors: true, windows: true, furniture: true, materials: true },
  });
  // Two answers, on purpose: the real worker may already have picked the job up when the POST answers.
  expect(['queued', 'preparing']).toContain(started.status);
  expect(started.url).toBeNull();

  let ready: Export | null = null;
  await expect
    .poll(
      async () => {
        const e = await must<Export>(page, 200, 'GET', `/plans/${plan.id}/exports/${started.id}`);
        if (e.status === 'ready') ready = e;
        return e.status;
      },
      { timeout: 90_000, intervals: [1_000], message: 'J-39 finishes the export' },
    )
    .toBe('ready');
  expect(ready!.file_name).toBe(`${BENCHMARK.name}, drawing sheets v1 A3.pdf`);

  // Stored: the export row points at a plan_export file in the private bucket.
  const [row] = await query<{ storage_key: string; mime: string; purpose: string; size: string }>(
    `SELECT f.storage_key, f.mime, f.purpose::text AS purpose, f.size_bytes::text AS size
       FROM plan_exports p JOIN files f ON f.id = p.file_id WHERE p.id = $1`,
    [started.id],
  );
  expect(row).toMatchObject({
    storage_key: `exports/plans/${started.id}.pdf`,
    mime: 'application/pdf',
    purpose: 'plan_export',
  });
  const url = new URL(ready!.url!);
  expect(url.pathname).toContain('/tatva-test-private/');

  // The download is a non-empty PDF of the stored size.
  const res = await fetch(ready!.url!);
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('application/pdf');
  const bytes = Buffer.from(await res.arrayBuffer());
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  expect(bytes.length).toBe(Number(row!.size));
});
