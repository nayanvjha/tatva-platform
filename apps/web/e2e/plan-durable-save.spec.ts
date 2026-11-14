import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { expect, type Page, test } from '@playwright/test';

// BF-080 walk in a real browser (Chromium): designs kept in IndexedDB. On a laptop (1440 by 900,
// project plan-durable-save) and a phone width (390 px, project plan-durable-save-phone):
// 1. old localStorage designs move across on first open and stay listed; "Download my project"
//    then "Open a project file" gives a new design with the same rooms and conversation; both
//    entries show at both widths;
// 2. (laptop) upload a PNG, trace one wall, reload, reopen: the plan image is back without
//    uploading again;
// 3. (laptop) the Simple status says "Saved on this device only" and explains it.
// Not part of the default run:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on pnpm --filter @tatva/web exec playwright test \
//     --project=plan-durable-save --project=plan-durable-save-phone
// Screenshots go to the BF-080 record folder.
const BASE = 'http://localhost:3000';
const SHOTS =
  process.env.PLAN_DURABLE_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-080';
const MODE_KEY = 'tatva.plans.mode.v1';

const phone = (name: string) => name.endsWith('-phone');

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** A plain 400 by 300 pixel PNG with a dark frame, made here so the test needs no file. */
function planPng(w = 400, h = 300): Buffer {
  const rows: Buffer[] = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 3, 0xf0);
    row[0] = 0;
    for (let x = 0; x < w; x++) {
      const edge = x < 8 || y < 8 || x >= w - 8 || y >= h - 8;
      if (edge) row.fill(0x20, 1 + x * 3, 4 + x * 3);
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function openStudio(page: Page, mode: 'simple' | 'advanced') {
  await page.goto(`${BASE}/healthz`);
  await page.evaluate(([k, m]) => window.localStorage.setItem(k!, m!), [MODE_KEY, mode]);
  await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
}

async function at(page: Page, x: number, y: number) {
  return page.evaluate(
    ([px, py]) => {
      const svg = document.querySelector('svg[role="application"]') as SVGSVGElement;
      const m = svg.getScreenCTM()!;
      return { x: m.a * px! + m.c * py! + m.e, y: m.b * px! + m.d * py! + m.f };
    },
    [x, y],
  );
}

/** Every value in one IndexedDB store of `tatva-plans`. */
function idbAll(page: Page, store: string) {
  return page.evaluate(
    (name) =>
      new Promise<unknown[]>((resolve, reject) => {
        const req = indexedDB.open('tatva-plans', 1);
        req.onsuccess = () => {
          const tx = req.result.transaction(name, 'readonly');
          const all = tx.objectStore(name).getAll();
          all.onsuccess = () => {
            resolve(all.result as unknown[]);
            req.result.close();
          };
          all.onerror = () => reject(new Error(String(all.error)));
        };
        req.onerror = () => reject(new Error(String(req.error)));
      }),
    store,
  );
}

/** Uploads the PNG from the Simple home, which opens the editor on the new design. */
async function uploadPlan(page: Page) {
  await page.getByRole('button', { name: 'Upload a plan I have' }).click();
  await page
    .getByLabel('Plan file')
    .setInputFiles({ name: 'flat-plan.png', mimeType: 'image/png', buffer: planPng() });
  await expect(page.locator('svg[role="application"]')).toBeVisible();
}

test.describe('Durable browser save (BF-080)', () => {
  test('old designs move across; Download my project, then Open a project file', async ({
    page,
  }, info) => {
    // 1. Make a real plan-2 scene with one room in this browser, to stand in for an old design
    //    (drawn at laptop width; the phone project goes back to 390 px for the walk itself).
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 1440, height: 900 });
    await openStudio(page, 'advanced');
    await uploadPlan(page);
    await page.keyboard.press('Escape');
    await page.keyboard.press('r');
    const a = await at(page, 600, 600);
    const b = await at(page, 2_600, 2_000);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(900);
    const [scene] = (await idbAll(page, 'plans')) as { name: string; rooms: unknown[] }[];
    expect(scene!.rooms.length).toBeGreaterThan(0);

    // 2. Put it back as an older Tatva kept it: localStorage only, with a BF-020 conversation.
    await page.goto(`${BASE}/healthz`);
    await page.evaluate(
      async ([raw, modeKey]) => {
        await new Promise<void>((resolve) => {
          const del = indexedDB.deleteDatabase('tatva-plans');
          del.onsuccess = del.onerror = del.onblocked = () => resolve();
        });
        const old = { ...(JSON.parse(raw!) as object), name: 'Old flat' };
        const at = '2026-11-10T10:00:00.000Z';
        window.localStorage.clear();
        window.localStorage.setItem(modeKey!, 'advanced');
        window.localStorage.setItem('tatva.plans.plan.v1.old1', JSON.stringify(old));
        window.localStorage.setItem(
          'tatva.plans.index.v1',
          JSON.stringify([{ id: 'old1', name: 'Old flat', updated_at: at, rooms: 1 }]),
        );
        window.localStorage.setItem(
          'tatva.plans.conversation.v1.old1',
          JSON.stringify({
            turns: [{ id: 't1', at, from: 'person', text: 'A 2BHK flat with an open kitchen' }],
          }),
        );
      },
      [JSON.stringify(scene), MODE_KEY],
    );

    await page.setViewportSize(size);

    // 3. First open after the change: the old design is moved and still listed.
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Continue my design' }).click();
    await expect(page.getByText('Old flat', { exact: true })).toBeVisible();
    expect(
      await page.evaluate(() => window.localStorage.getItem('tatva.plans.migrated-idb.v1')),
    ).not.toBeNull();
    expect(
      await page.evaluate(() => window.localStorage.getItem('tatva.plans.plan.v1.old1')),
    ).not.toBeNull();
    const moved = (await idbAll(page, 'design')) as { turns: { text: string }[] }[];
    expect(moved.map((d) => d.turns[0]?.text)).toEqual(['A 2BHK flat with an open kitchen']);
    await page.getByRole('button', { name: 'Open Old flat' }).click();
    await expect(page.locator('svg[role="application"]')).toBeVisible();

    // 4. Both project entries, at this width.
    await page.getByRole('button', { name: 'Export' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'Download my project' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Open a project file' })).toBeVisible();
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, `project-entries-${info.project.name}.png`) });

    // 5. Download, then open the file: a new design with the same rooms and conversation.
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', { name: 'Download my project' }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('Old-flat.tatva-project.json');
    const file = join(info.outputPath(), download.suggestedFilename());
    await download.saveAs(file);
    await dialog
      .locator('input[type="file"][aria-label="Open a project file"]')
      .setInputFiles(file);
    await expect.poll(async () => (await idbAll(page, 'projects')).length).toBe(2);
    const projects = (await idbAll(page, 'projects')) as { id: string; rooms: number }[];
    expect(projects.map((p) => p.rooms)).toEqual([1, 1]);
    for (const p of projects) expect(Object.keys(p)).not.toContain('mode');
    await expect.poll(async () => (await idbAll(page, 'design')).length).toBe(2);
    const turns = ((await idbAll(page, 'design')) as { turns: { text: string }[] }[]).map(
      (d) => d.turns[0]?.text,
    );
    expect(turns).toEqual(['A 2BHK flat with an open kitchen', 'A 2BHK flat with an open kitchen']);
    await page.getByRole('button', { name: 'Plans' }).click();
    await page.getByRole('button', { name: 'Continue my design' }).click();
    await expect(page.getByRole('button', { name: 'Open Old flat' })).toHaveCount(2);
  });

  test('a traced plan reopens with its image after a reload', async ({ page }, info) => {
    test.skip(phone(info.project.name), 'tracing with a mouse is a laptop walk');
    await openStudio(page, 'advanced');
    await uploadPlan(page);
    await expect(page.locator('svg[role="application"] image[href^="blob:"]')).toHaveCount(1);
    // Trace one wall with the Wall tool (the upload opens with it).
    for (const [x, y] of [
      [500, 500],
      [3_500, 500],
    ] as const) {
      const p = await at(page, x, y);
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(400);
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(900);
    await page.reload({ waitUntil: 'load' });
    await page.getByRole('button', { name: 'Continue my design' }).click();
    await page.getByRole('button', { name: 'Open flat-plan' }).click();
    await expect(page.locator('svg[role="application"]')).toBeVisible();
    await expect(page.locator('svg[role="application"] image[href^="blob:"]')).toHaveCount(1);
    // No "choose the file again" step was needed; the design still has its wall.
    expect(await page.getByLabel('Plan file').count()).toBe(0);
    await page.screenshot({ path: join(SHOTS, 'reopened-with-image.png') });
  });

  test('Simple says "Saved on this device only" and explains it', async ({ page }, info) => {
    test.skip(phone(info.project.name), 'one screenshot is enough');
    await openStudio(page, 'simple');
    await uploadPlan(page);
    await expect(page.getByText('Saved on this device only', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'What does this mean?' }).click();
    await expect(
      page.getByText(
        "Your design is kept in this browser on this device. Clearing the browser's data deletes it. Download your project to keep a copy.",
      ),
    ).toBeVisible();
    await page.screenshot({ path: join(SHOTS, 'saved-status.png') });
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).first().click();
    await expect(page.getByRole('button', { name: 'What does this mean?' })).toBeFocused();
  });
});
