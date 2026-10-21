// Usage: node oracle.cjs <worker-dir> <photocraft-cli> <out-dir>
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const [, , workerDir, cli, out] = process.argv;
const sharp = require(require.resolve('sharp', { paths: [workerDir] }));
const { cropToPixels, encodeDerivative, DERIVATIVES } = require(
  path.join(workerDir, 'dist/media/derivatives.js'),
);

async function photo(W, H) {
  // Deterministic structured test image: gradients plus hard-edged shapes (not noise).
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d9c7a8"/><stop offset="1" stop-color="#3a4b5c"/></linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#g)"/>
    <rect x="${W * 0.2}" y="${H * 0.3}" width="${W * 0.25}" height="${H * 0.4}" fill="#8b5a2b"/>
    <circle cx="${W * 0.7}" cy="${H * 0.45}" r="${H * 0.18}" fill="#e8e1d4"/>
    <line x1="0" y1="${H * 0.8}" x2="${W}" y2="${H * 0.78}" stroke="#222" stroke-width="${Math.max(2, W / 400)}"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

(async () => {
  const results = [];
  for (const [W, H] of [
    [4032, 3024],
    [3024, 4032],
    [1200, 900],
  ]) {
    const png = await photo(W, H);
    const inFile = path.join(out, `in-${W}x${H}.png`);
    require('node:fs').writeFileSync(inFile, png);
    for (const crop of [
      { x: 0.125, y: 0, w: 0.75, h: 1 },
      { x: 0.1, y: 0.2, w: 0.5, h: 0.5 },
      { x: 0.333, y: 0.111, w: 0.5, h: 0.6 },
    ]) {
      const r = cropToPixels(crop, W, H);
      const tatva = await sharp(png)
        .extract(r)
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const pcOut = path.join(out, `pc-${W}x${H}-${r.left}-${r.top}.png`);
      execFileSync(
        cli,
        [
          'run',
          inFile,
          '--cmd',
          'image.crop',
          '--params',
          JSON.stringify({ x: r.left, y: r.top, width: r.width, height: r.height }),
          '--out',
          pcOut,
        ],
        { stdio: 'pipe' },
      );
      const pc = await sharp(pcOut).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      let maxDiff = 0,
        same = tatva.info.width === pc.info.width && tatva.info.height === pc.info.height;
      if (same)
        for (let i = 0; i < tatva.data.length; i++)
          maxDiff = Math.max(maxDiff, Math.abs(tatva.data[i] - pc.data[i]));
      results.push({
        image: `${W}x${H}`,
        crop,
        rect: r,
        tatva: [tatva.info.width, tatva.info.height],
        photocraft: [pc.info.width, pc.info.height],
        sameSize: same,
        maxChannelDiff: same ? maxDiff : null,
      });
    }
  }
  // Timing: full J-12 derivative set (original, display, thumb) from decoded pixels, 5 runs each.
  const timing = [];
  const noisy = await sharp({
    create: {
      width: 4000,
      height: 3000,
      channels: 3,
      background: '#808080',
      noise: { type: 'gaussian', mean: 128, sigma: 60 },
    },
  })
    .jpeg({ quality: 95 })
    .toBuffer();
  for (const [label, bytes] of [
    ['structured 4032x3024', await photo(4032, 3024)],
    ['gaussian noise 4000x3000', noisy],
  ]) {
    const { data, info } = await sharp(bytes)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const src = () => sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } });
    const legacy = async () => {
      const jpeg = (img, q) =>
        img.jpeg({ quality: q, progressive: true, mozjpeg: true }).toBuffer();
      await jpeg(src(), 90);
      let d = await jpeg(src().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true }), 82);
      for (const [e, q] of [
        [2048, 72],
        [1600, 70],
        [1280, 65],
      ]) {
        if (d.length <= 1572864) break;
        d = await jpeg(src().resize(e, e, { fit: 'inside', withoutEnlargement: true }), q);
      }
      await jpeg(src().resize(640, 640, { fit: 'inside', withoutEnlargement: true }), 75);
    };
    const native = async () => {
      for (const k of ['original', 'display', 'thumb']) await encodeDerivative(src, DERIVATIVES[k]);
    };
    for (const [name, fn] of [
      ['legacy inline', legacy],
      ['derivatives.ts', native],
    ]) {
      await fn();
      const ms = [];
      for (let i = 0; i < 5; i++) {
        const t = process.hrtime.bigint();
        await fn();
        ms.push(Number(process.hrtime.bigint() - t) / 1e6);
      }
      ms.sort((a, b) => a - b);
      timing.push({
        input: label,
        impl: name,
        median_ms: Math.round(ms[2]),
        min_ms: Math.round(ms[0]),
        max_ms: Math.round(ms[4]),
        rss_mb: Math.round(process.memoryUsage().rss / 1048576),
      });
    }
  }
  console.log(
    JSON.stringify({ node: process.version, sharp: sharp.versions, results, timing }, null, 1),
  );
})();
