// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { seriousViolations } from './axe-check';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('accessibility checker (DS-030)', () => {
  it('reports a button with no name and passes a named one', async () => {
    document.body.innerHTML =
      '<main><button type="button"><svg aria-hidden="true"></svg></button></main>';
    const bad = await seriousViolations(document.body);
    expect(bad.map((v) => v.id)).toContain('button-name');
    document.body.innerHTML = '<main><button type="button">Zoom in</button></main>';
    expect(await seriousViolations(document.body)).toEqual([]);
  });
});
