import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SiteImage } from './SiteImage';
import { SIZES, siteImageSrc, siteImageSrcSet } from './site-image';

/** G-03 task 12: one responsive public image from the stored variants. */
const ID = '0b2f1c5e-8a1d-4c39-9f0e-2d6c3a1b4e5f';

describe('SiteImage', () => {
  it('builds srcset from the variants every image has, widest last', () => {
    expect(siteImageSrcSet(ID)).toBe(`/images/${ID}/thumb 640w, /images/${ID}/display 2048w`);
    expect(siteImageSrcSet(ID, ['w800', 'w400'])).toBe(
      `/images/${ID}/w400 400w, /images/${ID}/thumb 640w, /images/${ID}/w800 800w, /images/${ID}/display 2048w`,
    );
    expect(siteImageSrc(ID)).toBe(`/images/${ID}/display`);
  });

  it('emits srcset and sizes, lazy by default, eager with high priority for the hero', () => {
    const lazy = renderToStaticMarkup(
      <SiteImage fileId={ID} alt="A kitchen" ratio="landscape" sizes={SIZES.third} />,
    );
    expect(lazy).toContain(`srcSet="/images/${ID}/thumb 640w, /images/${ID}/display 2048w"`);
    expect(lazy).toContain(`sizes="${SIZES.third}"`);
    expect(lazy).toContain('loading="lazy"');
    expect(lazy).not.toContain('fetchPriority');
    const hero = renderToStaticMarkup(
      <SiteImage fileId={ID} alt="A kitchen" ratio="landscape" sizes="100vw" priority />,
    );
    expect(hero).toContain('loading="eager"');
    expect(hero).toContain('fetchPriority="high"');
  });
});
