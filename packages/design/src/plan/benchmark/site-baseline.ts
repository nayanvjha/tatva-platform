/**
 * The plot limit baseline (BF-040, D-BF-0402): for every fixture with a plot, the number of
 * returned layouts that carry a PL-SITE-01 to PL-SITE-04 warning (`variants_with_site_limit`), as
 * measured on main 97ad2a1 on 14 Nov 2026. It is a ceiling, not a target: `site-findings.test.ts`
 * fails if any fixture gets worse. Later prompts lower it as they fix the generators, and BF-042
 * sets every value to 0.
 */
export const SITE_LIMIT_BASELINE: Readonly<{
  v2: Readonly<Record<string, number>>;
  multifloor: Readonly<Record<string, number>>;
}> = Object.freeze({
  /** Generator v2, single floor: 21 of the 52 layouts on the 18 plots that return layouts. */
  v2: Object.freeze({
    's01-rect-top': 0,
    's02-rect-right': 0,
    's03-rect-bottom': 0,
    's04-rect-left': 0,
    's05-rect-noroad': 3,
    's06-rect-4bhk': 3,
    'l01-lshape-2bhk': 0,
    'l02-lshape-3bhk-vastu': 3,
    'l03-lshape-1bhk': 0,
    'l04-lshape-3bhk': 3,
    't01-trap-2bhk': 0,
    't02-trap-3bhk': 3,
    't03-trap-narrowing': 0,
    't04-trap-4bhk': 3,
    'c01-corner-2bhk': 0,
    'c02-corner-3bhk': 0,
    'c03-corner-1bhk': 0,
    'c04-corner-4bhk': 3,
    'x03-setbacks-collapse': 0,
    'x04-site-too-small': 0,
  }),
  /** The multi-floor path: 3 of the 6 homes on the 2 plots that return homes. */
  multifloor: Object.freeze({
    'mf14-site-rectangle': 0,
    'mf15-site-national': 3,
    'mf16-refuse-floor-limit': 0,
    'mf19-refuse-l-plot': 0,
  }),
});
