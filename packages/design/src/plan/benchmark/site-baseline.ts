/**
 * The plot limit baseline (BF-040, D-BF-0402): for every fixture with a plot, the number of
 * returned layouts that carry a PL-SITE-01 to PL-SITE-04 warning (`variants_with_site_limit`), as
 * measured on main 97ad2a1 on 14 Nov 2026 (21 of 52 v2 layouts, 3 of 6 multi-floor homes). It is
 * a ceiling: `site-findings.test.ts` fails if any fixture gets worse. BF-042 (D-BF-0422) capped
 * the frame to the allowed footprint and made the plot limits hard, so every value is now 0.
 * BF-043 adds v1 (9 of 30 layouts before): v1 runs through `generateHome`'s hard check filter,
 * so every v1 value is 0 as well.
 */
export const SITE_LIMIT_BASELINE: Readonly<{
  v1: Readonly<Record<string, number>>;
  v2: Readonly<Record<string, number>>;
  multifloor: Readonly<Record<string, number>>;
}> = Object.freeze({
  /** Generator v1 through `generateHome` (BF-043): 0 on every plot it can run on (BF-040: 9 of
   * 30 layouts). */
  v1: Object.freeze({
    's01-rect-top': 0,
    's02-rect-right': 0,
    's03-rect-bottom': 0,
    's04-rect-left': 0,
    's05-rect-noroad': 0,
    's06-rect-4bhk': 0,
    'l01-lshape-2bhk': 0,
    'l02-lshape-3bhk-vastu': 0,
    'l03-lshape-1bhk': 0,
    'l04-lshape-3bhk': 0,
    't01-trap-2bhk': 0,
    't02-trap-3bhk': 0,
    't03-trap-narrowing': 0,
    't04-trap-4bhk': 0,
    'c01-corner-2bhk': 0,
    'c02-corner-3bhk': 0,
    'c03-corner-1bhk': 0,
    'c04-corner-4bhk': 0,
    'x03-setbacks-collapse': 0,
    'x04-site-too-small': 0,
  }),
  /** Generator v2, single floor: 0 of the 52 layouts on the 18 plots that return layouts (BF-040
   * measured 21). */
  v2: Object.freeze({
    's01-rect-top': 0,
    's02-rect-right': 0,
    's03-rect-bottom': 0,
    's04-rect-left': 0,
    's05-rect-noroad': 0,
    's06-rect-4bhk': 0,
    'l01-lshape-2bhk': 0,
    'l02-lshape-3bhk-vastu': 0,
    'l03-lshape-1bhk': 0,
    'l04-lshape-3bhk': 0,
    't01-trap-2bhk': 0,
    't02-trap-3bhk': 0,
    't03-trap-narrowing': 0,
    't04-trap-4bhk': 0,
    'c01-corner-2bhk': 0,
    'c02-corner-3bhk': 0,
    'c03-corner-1bhk': 0,
    'c04-corner-4bhk': 0,
    'x03-setbacks-collapse': 0,
    'x04-site-too-small': 0,
  }),
  /** The multi-floor path: no home over a limit on the plots that return homes (BF-040: 3); EC-014
   * added the L-shaped plot (mf19), which now returns homes. */
  multifloor: Object.freeze({
    'mf14-site-rectangle': 0,
    'mf15-site-national': 0,
    'mf16-refuse-floor-limit': 0,
    'mf19-l-plot': 0,
  }),
});
