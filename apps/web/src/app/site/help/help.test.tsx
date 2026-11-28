import { ECOSYSTEM_HELP } from '@tatva/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import HelpPage from './page';

describe('EC-X-05 web help (EC-003)', () => {
  it('shows how Tatva AI works and every label with its meaning', () => {
    const out = renderToStaticMarkup(<HelpPage />)
      .replace(/&#x27;/g, "'")
      .replace(/&quot;/g, '"');
    expect(out).toContain('How Tatva AI works');
    expect(out).toContain('What the labels mean');
    for (const s of ECOSYSTEM_HELP.labels.sections)
      for (const t of s.terms) expect(out).toContain(`<dt>${t.term}</dt>`);
    expect(out).toContain('Vastu is traditional guidance.');
  });

  it('says Tatva AI photos may be processed outside India (spec 12.4.5, EC-022)', () => {
    const out = renderToStaticMarkup(<HelpPage />);
    expect(out).toContain('may be processed outside India');
  });

  it('uses none of the banned words (spec 12.13)', () => {
    const text = JSON.stringify(ECOSYSTEM_HELP);
    expect(text).not.toMatch(/—|Vastu compliant|100%|guaranteed|\bapproved\b/i);
  });
});
