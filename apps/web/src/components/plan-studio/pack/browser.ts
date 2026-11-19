import type { PlanDisplayUnits } from '@tatva/contracts';
import { optionName, optionStrengths } from '@tatva/design';
import { readPlanOptions } from '../conversation/draft-store';
import type { ChosenDesign } from './summary';
import type { SummaryFonts } from './summary-pdf';

/**
 * BF-160: the browser-only parts the pack builder is handed (it never reads the DOM itself): the
 * picture maker, the fonts the web already serves, and BF-050's chosen design from the
 * conversation draft.
 */

/** The plan drawing as PNG bytes, drawn on a canvas (as the export dialog's PNG). */
export async function svgToPng(svg: string): Promise<Uint8Array | null> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(3, 4_000 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const blob: Blob | null = await new Promise((r) => c.toBlob(r, 'image/png'));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function fontBytes(path: string): Promise<Uint8Array> {
  const res = await fetch(path);
  if (!res.ok) throw new Error(path);
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * IBM Plex Sans 400 and 500, as the web serves them; null when they cannot be read. BF-196: with
 * Noto Sans Devanagari 400 and 500 for Hindi names (left out, so Hindi prints "?", when they fail).
 */
export async function loadPackFonts(): Promise<SummaryFonts | null> {
  try {
    const [regular, medium] = await Promise.all(
      ['/fonts/pack/IBMPlexSans-400.ttf', '/fonts/pack/IBMPlexSans-500.ttf'].map(fontBytes),
    );
    const devanagari = await Promise.all(
      ['/fonts/pack/NotoSansDevanagari-400.ttf', '/fonts/pack/NotoSansDevanagari-500.ttf'].map(
        fontBytes,
      ),
    ).then(
      ([r, m]) => ({ regular: r!, medium: m! }),
      () => null,
    );
    return { regular: regular!, medium: medium!, devanagari };
  } catch {
    return null;
  }
}

/** BF-050: the design chosen from the options, with its one-line strength, if there is one. */
export function chosenDesign(planId: string, units: PlanDisplayUnits): ChosenDesign | null {
  const state = readPlanOptions(planId);
  if (!state?.list || !state.chosenKey) return null;
  const i = state.list.findIndex((o) => o.key === state.chosenKey);
  if (i < 0) return null;
  const strength = optionStrengths(state.list, units)[i];
  return strength ? { name: optionName(state.list[i]!), strength: strength.text } : null;
}
