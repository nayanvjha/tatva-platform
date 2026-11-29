import { expect, test } from '@playwright/test';
import { ask, log, needsBeginner, openHome, step, watchModelCalls } from './plan-beginner-helpers';

// BF-170: Hinglish. "ek pooja room chahiye, 2BHK, 25 by 40" is read by the rule-based reader; every
// value marked "You said" carries a quote ("From your words: ...") that is the person's own words,
// and nothing is guessed: "25 by 40" has no unit, so the plot stays "Not known yet" and is asked.
const SENTENCE = 'ek pooja room chahiye, 2BHK, 25 by 40';

test.describe('Hinglish (BF-170)', () => {
  needsBeginner();

  test('every value read is tied to a quote of the sentence', async ({ page }, info) => {
    test.setTimeout(120_000);
    const model = watchModelCalls(page);
    await openHome(page);
    await ask(page, SENTENCE);
    const understood = log(page)
      .getByRole('listitem')
      .filter({ hasText: /^Tatva/ })
      .filter({ hasText: 'Here is what I understood' })
      .first();
    await expect(understood).toBeVisible();
    const lines = await understood
      .getByRole('list')
      .first()
      .getByRole('listitem')
      .evaluateAll((els) =>
        els.map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim()),
      );
    info.annotations.push({ type: 'understood', description: lines.join(' | ') });

    const said = lines.filter((l) => l.includes('You said'));
    expect(said.length).toBeGreaterThanOrEqual(2);
    for (const line of said) {
      const quote = /From your words: "([^"]+)"/.exec(line)?.[1];
      expect(quote, `"${line}" has a quote`).toBeTruthy();
      expect(SENTENCE.toLowerCase(), `"${quote}" is the person's words`).toContain(
        quote!.toLowerCase(),
      );
    }
    expect(said.some((l) => /^Bedrooms: 2\b/.test(l))).toBe(true);
    expect(said.some((l) => /pooja/i.test(l))).toBe(true);
    // A plot without a unit is not guessed.
    expect(lines.find((l) => l.startsWith('Plot'))).toMatch(/Not known yet/);
    await expect(page.getByRole('group', { name: /How big is your plot\?/ })).toBeVisible();
    await expect(log(page)).toContainText("Understood by Tatva's rule-based reader (not Tatva AI)");
    await step(page, info, '01-understood');
    expect(model, 'no request to a model route').toEqual([]);
  });
});
