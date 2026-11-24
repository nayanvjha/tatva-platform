// Automated grid checklist (ICON_SPECIFICATION.md section 10, items 1 to 5 and the straight-stroke
// half of item 7) on every shipped drawing, authored and after SVGO. Run by `pnpm test`.
// Prints the count of Tatva drawings against legacy glyphs; exits 1 on any failure.
import { outputs } from './build.mjs';

try {
  const { icons, drawn } = await outputs();
  let variants = 0;
  for (const d of drawn.values()) for (const v of Object.values(d)) variants += v.fill ? 2 : 1;
  console.log(
    `grid checklist: ${drawn.size} names (${variants} drawings incl. filled variants) pass; ${icons.length - drawn.size} names still on legacy glyphs`,
  );
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
