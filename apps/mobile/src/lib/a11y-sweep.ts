import { StyleSheet } from 'react-native';
import type { ReactTestInstance } from 'react-test-renderer';

/**
 * The accessibility sweep (Track C Part 14, TC14.5; D-TC-115). Walks a rendered tree from
 * `@testing-library/react-native` and reports what jest can check without a device:
 *
 * - `role`: a pressable with no `accessibilityRole` (or `role`);
 * - `name`: a pressable with no label and no text to read out;
 * - `target`: a pressable whose known size, plus its `hitSlop`, is under 44 pt on a side;
 * - `caption`: a caption under a tile image without `numberOfLines` of 1 or 2;
 * - `fixed-height`: a container with a fixed `height` around text, which clips at large text sizes.
 *
 * Sizes that come from layout (flex, padding, the text itself) are not known in jest and are not
 * judged; the founder's walk at the largest text size covers them. Elements hidden from assistive
 * technology are skipped with their children. Only test code imports this file.
 */

export const MIN_TARGET_PT = 44;

export type A11yRule = 'role' | 'name' | 'target' | 'caption' | 'fixed-height';

export interface A11yIssue {
  rule: A11yRule;
  /** A short way to find the element: its testID, label or text, and its host type. */
  where: string;
  detail?: string;
}

type Props = Record<string, unknown>;

const isHost = (node: ReactTestInstance) => typeof node.type === 'string';
/** The host type's name ("View", "Text", "Image"), or an empty string for a composite. */
const kind = (node: ReactTestInstance): string => (typeof node.type === 'string' ? node.type : '');

const hidden = (p: Props) =>
  p.accessibilityElementsHidden === true ||
  p['aria-hidden'] === true ||
  p.importantForAccessibility === 'no-hide-descendants';

/** A host element a finger can press: Pressable and Touchable* hosts, or pressable text. */
function pressable(node: ReactTestInstance): boolean {
  const p = node.props;
  if (!isHost(node) || p.accessible === false || p.disabled === true) return false;
  if (['TextInput', 'RCTSwitch', 'AndroidSwitch'].includes(kind(node))) return false;
  return (
    typeof p.onClick === 'function' ||
    typeof p.onPress === 'function' ||
    typeof p.onStartShouldSetResponder === 'function'
  );
}

function textOf(node: ReactTestInstance | string): string {
  if (typeof node === 'string') return node;
  if (hidden(node.props)) return '';
  return node.children.map(textOf).join('');
}

function hostDescendants(node: ReactTestInstance): ReactTestInstance[] {
  const out: ReactTestInstance[] = [];
  const walk = (n: ReactTestInstance) => {
    for (const c of n.children) {
      if (typeof c === 'string') continue;
      if (isHost(c)) out.push(c);
      walk(c);
    }
  };
  walk(node);
  return out;
}

function slop(value: unknown): { h: number; v: number } {
  if (typeof value === 'number') return { h: value * 2, v: value * 2 };
  if (value && typeof value === 'object') {
    const s = value as { top?: number; bottom?: number; left?: number; right?: number };
    return { h: (s.left ?? 0) + (s.right ?? 0), v: (s.top ?? 0) + (s.bottom ?? 0) };
  }
  return { h: 0, v: 0 };
}

function describe(node: ReactTestInstance): string {
  const p = node.props;
  const id =
    (p.testID as string | undefined) ??
    (p.accessibilityLabel as string | undefined) ??
    (textOf(node).trim().slice(0, 40) || undefined);
  return `${String(node.type)}${id ? ` "${id}"` : ''}`;
}

const numeric = (v: unknown): number | null => (typeof v === 'number' ? v : null);

/** Every issue in the tree under `root` (usually `screen.root`), in tree order. */
export function a11ySweep(root: ReactTestInstance): A11yIssue[] {
  const issues: A11yIssue[] = [];

  const visit = (node: ReactTestInstance, insideTile: boolean) => {
    const p = node.props;
    if (hidden(p)) return;
    let tile = insideTile;
    if (isHost(node)) {
      const style = (StyleSheet.flatten(p.style as never) ?? {}) as Record<string, unknown>;
      if (pressable(node)) {
        const where = describe(node);
        if (!p.accessibilityRole && !p.role) issues.push({ rule: 'role', where });
        const name =
          (p.accessibilityLabel as string | undefined) ??
          (p['aria-label'] as string | undefined) ??
          textOf(node);
        if (!name || name.trim().length === 0) issues.push({ rule: 'name', where });
        const s = slop(p.hitSlop);
        const w = numeric(style.width) ?? numeric(style.minWidth);
        const h = numeric(style.height) ?? numeric(style.minHeight);
        if (w !== null && w + s.h < MIN_TARGET_PT)
          issues.push({ rule: 'target', where, detail: `width ${w} + hitSlop ${s.h}` });
        if (h !== null && h + s.v < MIN_TARGET_PT)
          issues.push({ rule: 'target', where, detail: `height ${h} + hitSlop ${s.v}` });
        // A pressable with an image and text is a tile: its captions must stay short.
        const hosts = hostDescendants(node);
        if (hosts.some((c) => kind(c) === 'Image')) tile = true;
      }
      if (kind(node) === 'Text' && insideTile && !hidden(p)) {
        const lines = numeric(p.numberOfLines);
        if (lines === null || lines < 1 || lines > 2)
          issues.push({
            rule: 'caption',
            where: describe(node),
            detail: `numberOfLines ${String(p.numberOfLines)}`,
          });
        // Text inside text is styled inline; its parent was judged.
        return;
      }
      // A box of fixed height that holds text which can still grow. A photo box (its height comes
      // from the photo's shape) and text that keeps its size or its line count are not judged.
      const inside = isHost(node) && kind(node) === 'View' ? hostDescendants(node) : [];
      if (
        kind(node) === 'View' &&
        numeric(style.height) !== null &&
        !inside.some((c) => kind(c) === 'Image') &&
        inside.some(
          (c) =>
            kind(c) === 'Text' &&
            textOf(c).trim().length > 0 &&
            c.props.allowFontScaling !== false &&
            numeric(c.props.numberOfLines) === null,
        )
      ) {
        issues.push({
          rule: 'fixed-height',
          where: describe(node),
          detail: `height ${String(style.height)}`,
        });
      }
    }
    for (const c of node.children) if (typeof c !== 'string') visit(c, tile);
  };

  visit(root, false);
  return dedupe(issues);
}

/** A composite and its host can describe one element twice; keep one of each. */
function dedupe(issues: A11yIssue[]): A11yIssue[] {
  const seen = new Set<string>();
  return issues.filter((i) => {
    const key = `${i.rule}|${i.where}|${i.detail ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
