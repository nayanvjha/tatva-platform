/**
 * Places a floating element at (x, y) in the viewport, kept inside the window. Uses CSSOM
 * properties set from script: allowed under the nonce CSP, unlike a style attribute.
 */
export function placeAt(el: HTMLElement, x: number, y: number): void {
  const r = el.getBoundingClientRect();
  const vw = window.innerWidth || r.width;
  const vh = window.innerHeight || r.height;
  el.style.setProperty('left', `${Math.max(0, Math.min(x, vw - r.width))}px`);
  el.style.setProperty('top', `${Math.max(0, Math.min(y, vh - r.height))}px`);
}

/** Places a floating element under its anchor, aligned to the anchor's start edge. */
export function placeUnder(el: HTMLElement, anchor: Element, gap = 4): void {
  const a = anchor.getBoundingClientRect();
  placeAt(el, a.left, a.bottom + gap);
}

/** True for targets where the browser's own context menu and keys must win (G-01 section 9). */
export function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return (
    target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]') !==
    null
  );
}

/** Elements that can take focus inside a container, in tab order. */
export function focusables(root: HTMLElement): HTMLElement[] {
  return [
    ...root.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ].filter((el) => !el.hasAttribute('inert') && el.getAttribute('aria-hidden') !== 'true');
}

/** Puts focus back on the element that had it (an HTML or SVG element, e.g. the plan canvas). */
export function restoreFocus(el: Element | null): void {
  if (el instanceof HTMLElement || el instanceof SVGElement) el.focus();
}
