/**
 * BF-160 tests: the text of a PDF, page by page, read with `pdfjs-dist` (already a web
 * dependency). Test helper only; never imported by the app.
 */
export async function pdfText(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({
    data: bytes.slice(),
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    // Text only: no glyph data is needed, so the standard-font warnings are silenced.
    verbosity: 0,
  }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const lines: string[] = [];
    for (const item of content.items) {
      if ('str' in item) lines.push(item.str);
    }
    pages.push(lines.join('\n'));
  }
  await doc.destroy();
  return pages.join('\n');
}
