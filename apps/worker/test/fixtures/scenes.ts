import sharp from 'sharp';

/**
 * Synthetic room-like scenes for the MB-2 feature tests, drawn in code (no third-party images, so no
 * licence question; test/fixtures/README.md). Each is a JPEG at the given size.
 */
export async function scene(
  kind: 'living' | 'kitchen',
  width = 1600,
  height = 1200,
): Promise<Buffer> {
  const svg =
    kind === 'living'
      ? `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 160 120">
           <rect width="160" height="120" fill="#efe6d6"/>
           <rect y="80" width="160" height="40" fill="#7d5d2e"/>
           <rect x="20" y="15" width="45" height="40" fill="#bcd4e6"/>
           <rect x="85" y="55" width="60" height="25" rx="4" fill="#6f7358"/>
           <circle cx="40" cy="95" r="10" fill="#1e1d1a"/>
         </svg>`
      : `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 160 120">
           <rect width="160" height="120" fill="#ffffff"/>
           <rect x="0" y="0" width="80" height="120" fill="#2b2b2b"/>
           <rect x="95" y="10" width="55" height="30" fill="#c25b3c"/>
           <rect x="90" y="70" width="70" height="50" fill="#d4a017"/>
           <rect x="10" y="60" width="60" height="8" fill="#e8d9c0"/>
         </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 92 }).toBuffer();
}

/** The same picture after a phone app re-saved it: slightly smaller and at another quality. */
export async function resaved(jpeg: Buffer): Promise<Buffer> {
  const meta = await sharp(jpeg).metadata();
  return sharp(jpeg)
    .resize(Math.round(meta.width * 0.97))
    .jpeg({ quality: 70 })
    .toBuffer();
}
