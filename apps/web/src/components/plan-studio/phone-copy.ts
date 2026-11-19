/**
 * BF-150: the phone journey's own words, by their BF-010 copy deck key (`design-sheets/copy.md`).
 * "Show more" and "Show less" are the conversation's (`sheet.show_more`, `sheet.show_less`).
 */
export const PHONE_COPY = {
  'phone.back_to_plan': 'Back to plan',
  'phone.3d_failed': '3D could not start on this phone. The plan shows everything.',
  'phone.advanced_line':
    'Detailed drawing is easier on a laptop or tablet. You can still make small changes here.',
  'compare.next_option': 'Next option',
  'compare.previous_option': 'Previous option',
  'compare.position': 'Option {n} of {total}',
} as const;

/** Whether this browser can give a WebGL context (checked before 3D opens on a phone). */
export function webglAvailable(): boolean {
  try {
    if (typeof document === 'undefined') return false;
    const c = document.createElement('canvas');
    return Boolean(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}
