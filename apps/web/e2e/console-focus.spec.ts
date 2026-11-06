import { expect, test, type Page } from '@playwright/test';
import { signInStaff } from './session';

const ADMIN = 'http://admin.localhost:3000';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// TC14.5 item 4 (D-TC-114, D-TC-115): on the Studio and library console pages, Tab walks the
// controls in reading order (the order they appear in the page, with no positive tabindex) and each
// stop shows a visible focus ring. Keyboard only; over the stub API. Desktop project only: phones
// have no Tab key.

interface Stop {
  name: string;
  order: number;
  visible: boolean;
  ring: boolean;
}

/** Tabs through the page until focus leaves it or comes back round; returns every stop. */
async function tabStops(page: Page, max = 60): Promise<Stop[]> {
  const stops: Stop[] = [];
  const seen = new Set<string>();
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const all = Array.from(document.querySelectorAll('*'));
      const style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      const label =
        el.getAttribute('aria-label') ??
        (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 60) ??
        el.tagName;
      return {
        key: `${all.indexOf(el)}`,
        name: `${el.tagName.toLowerCase()} "${label}"`,
        order: all.indexOf(el),
        visible: box.width > 0 && box.height > 0,
        ring:
          (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) ||
          style.boxShadow !== 'none',
      };
    });
    if (!stop || seen.has(stop.key)) break;
    seen.add(stop.key);
    stops.push({ name: stop.name, order: stop.order, visible: stop.visible, ring: stop.ring });
  }
  return stops;
}

async function expectReadingOrder(page: Page, minimum: number) {
  const positive = await page.evaluate(
    () =>
      Array.from(document.querySelectorAll('[tabindex]')).filter(
        (e) => Number(e.getAttribute('tabindex')) > 0,
      ).length,
  );
  expect(positive).toBe(0);
  const stops = await tabStops(page);
  expect(stops.length).toBeGreaterThanOrEqual(minimum);
  for (let i = 1; i < stops.length; i += 1) {
    expect(
      {
        from: stops[i - 1]!.name,
        to: stops[i]!.name,
        forward: stops[i]!.order > stops[i - 1]!.order,
      },
      'focus moves forward through the page',
    ).toEqual({ from: stops[i - 1]!.name, to: stops[i]!.name, forward: true });
  }
  for (const s of stops) {
    expect({ stop: s.name, visible: s.visible, ring: s.ring }).toEqual({
      stop: s.name,
      visible: true,
      ring: true,
    });
  }
  return stops;
}

test.describe('console focus order (TC14.5)', () => {
  test.skip(({ isMobile }) => isMobile, 'phones have no Tab key');

  test('Studio designs list', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/studio`);
    await expect(page.getByRole('heading', { level: 1, name: 'Studio' })).toBeVisible();
    const stops = await expectReadingOrder(page, 8);
    // The row actions are reachable from the keyboard.
    expect(stops.some((s) => s.name.includes('Publish Lime plaster living room'))).toBe(true);
  });

  test('a design edit: the dialog takes focus and keeps it in reading order', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/studio`);
    await page.getByRole('button', { name: 'Edit Lime plaster living room' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit Lime plaster living room' });
    await expect(dialog).toBeVisible();
    const inside = await page.evaluate(() => {
      const d = document.querySelector('[role="dialog"]');
      return Boolean(d && document.activeElement && d.contains(document.activeElement));
    });
    expect(inside).toBe(true);
    // The native modal makes the page inert: Tab walks the dialog's controls forward and, past
    // the last one, leaves for the browser's own controls (the body is then active), never for a
    // control of the page behind.
    const order: number[] = [];
    let outside = 0;
    for (let i = 0; i < 12; i += 1) {
      const stop = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        const d = document.querySelector('[role="dialog"]');
        if (!el || el === document.body)
          return { where: 'browser' as const, order: -1, ring: true };
        const style = getComputedStyle(el);
        return {
          where: d?.contains(el) ? ('dialog' as const) : ('page' as const),
          order: Array.from(document.querySelectorAll('*')).indexOf(el),
          ring:
            (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) ||
            style.boxShadow !== 'none',
        };
      });
      if (stop.where === 'page') outside += 1;
      if (stop.where === 'dialog') {
        if (i > 0) expect(stop.ring).toBe(true);
        order.push(stop.order);
      }
      await page.keyboard.press('Tab');
    }
    expect(outside).toBe(0);
    expect(order.length).toBeGreaterThanOrEqual(3);
    // Forward through the dialog, starting again from its first control after each lap.
    const firstLap = order.slice(0, order.indexOf(Math.max(...order)) + 1);
    for (let i = 1; i < firstLap.length; i += 1)
      expect(firstLap[i]!).toBeGreaterThan(firstLap[i - 1]!);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });

  test('Studio categories', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/studio?view=categories`);
    await expect(page.getByRole('button', { name: 'Retire Living rooms' })).toBeVisible();
    await expectReadingOrder(page, 6);
  });

  test('Library assets', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/studio/library`);
    await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();
    const stops = await expectReadingOrder(page, 6);
    expect(stops.some((s) => s.name.includes('Planted balcony'))).toBe(true);
  });

  test('a library asset page', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/studio/library/${id(221)}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Planted balcony' })).toBeVisible();
    const stops = await expectReadingOrder(page, 4);
    expect(stops.some((s) => s.name.includes('Publish'))).toBe(true);
  });
});
