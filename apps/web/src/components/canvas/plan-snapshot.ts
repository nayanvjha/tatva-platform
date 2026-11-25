import { planSvg } from '@tatva/design';
import type { PlanScene } from '@tatva/contracts';

/**
 * G-14 (09_CANVAS section 6): a plan placed on a canvas is a picture drawn on this device from the
 * plan's current version (the same drawing as the plan's SVG export), at most 2000 pixels on its long
 * side, uploaded as a canvas asset. The element keeps the plan id and version so it can be refreshed.
 */
export const SNAPSHOT_LONG_SIDE = 2000;

export function snapshotSize(
  w: number,
  h: number,
  long = SNAPSHOT_LONG_SIDE,
): { w: number; h: number } {
  const k = long / Math.max(w, h, 1);
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

export async function planSnapshotPng(scene: PlanScene): Promise<Blob | null> {
  const svg = planSvg(scene, { title: true });
  const vb = /viewBox="([-\d.\s]+)"/.exec(svg)?.[1]?.trim().split(/\s+/).map(Number);
  const size = snapshotSize(vb?.[2] ?? 1600, vb?.[3] ?? 1200);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise<void>((ok, fail) => {
      img.onload = () => ok();
      img.onerror = () => fail(new Error('plan picture'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = size.w;
    canvas.height = size.h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle =
      getComputedStyle(document.documentElement).getPropertyValue('--tv-surface-card').trim() ||
      'transparent';
    ctx.fillRect(0, 0, size.w, size.h);
    ctx.drawImage(img, 0, 0, size.w, size.h);
    return await new Promise((r) => canvas.toBlob((b) => r(b), 'image/png'));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
