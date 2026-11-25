import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Icon, iconPhase, isFillable, type IconName } from './index';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe('web Icon', () => {
  it('is hidden from assistive tech without a label', () => {
    const out = html(<Icon name="search" />);
    expect(out).toContain('aria-hidden="true"');
    expect(out).not.toContain('role="img"');
  });

  it('is an image with an accessible name when labelled', () => {
    const out = html(<Icon name="search" label="Search" />);
    expect(out).toContain('role="img"');
    expect(out).toContain('aria-label="Search"');
    expect(out).not.toContain('aria-hidden');
  });

  it('draws Tatva glyphs with square caps and the legacy glyph otherwise', () => {
    const tatva = html(<Icon name="home" size={24} />);
    expect(tatva).toContain('data-icon-phase="tatva"');
    expect(tatva).toContain('stroke-linecap="square"');
    expect(tatva).toContain('stroke-width="1.5"');
    expect(iconPhase('archive')).toBe('legacy');
    const legacy = html(<Icon name="archive" />);
    expect(legacy).toContain('data-icon-phase="legacy"');
    expect(legacy).toContain('width="20"');
  });

  it('keeps the rendered stroke weight per size (section 4)', () => {
    expect(html(<Icon name="add" size={16} />)).toContain('stroke-width="1.875"'); // 1.25 px at 16
    expect(html(<Icon name="add" size={32} />)).toContain('stroke-width="1.5"'); // 2 px at 32
  });

  it('fills only fillable names and falls back to the outline otherwise', () => {
    expect(html(<Icon name="home" filled />)).toContain('data-filled="true"');
    const name: IconName = 'search';
    expect(isFillable(name)).toBe(false);
    // @ts-expect-error filled is a type error for a name with no filled variant
    const out = html(<Icon name="search" filled />);
    expect(out).not.toContain('data-filled');
    expect(out).toContain('data-icon="search"');
  });

  it('maps tone to semantic tokens and lets color win', () => {
    expect(html(<Icon name="status-success" tone="success" />)).toContain(
      'var(--tv-status-success-text)',
    );
    expect(html(<Icon name="close" tone="success" color="red" />)).toContain('color:red');
    expect(html(<Icon name="close" />)).not.toContain('style=');
  });
});
