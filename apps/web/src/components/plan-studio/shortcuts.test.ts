import { describe, expect, it } from 'vitest';
import {
  isCharacterKey,
  formatCombo,
  formatKeys,
  matchShortcut,
  shortcut,
  SHORTCUTS,
  type ShortcutWhen,
} from './shortcuts';

/** Every key press a combination stands for, as `mod|shift|key` (loose ones in both shifts). */
function presses(combo: string, loose: boolean): string[] {
  const parts = combo.split(/\+(?=.)/);
  const key = parts[parts.length - 1]!.toLowerCase();
  const mod = parts.includes('Mod');
  const shift = parts.includes('Shift');
  return (loose ? [false, true] : [shift]).map((s) => `${mod}|${s}|${key}`);
}

describe('shortcut registry (DS-029)', () => {
  it('has no two shortcuts on the same keys in contexts that apply together', () => {
    // `editor` shortcuts apply everywhere, so each context is checked together with them.
    const contexts: ShortcutWhen[] = [
      'editor',
      'selection',
      'canvas',
      'drag',
      'measure',
      'dimension',
      'note',
    ];
    for (const when of contexts) {
      const seen = new Map<string, string>();
      const list = SHORTCUTS.filter(
        (s) => s.when === when || (when === 'selection' && s.when === 'editor'),
      );
      for (const s of list) {
        for (const k of s.keys) {
          for (const p of presses(k, !!s.loose)) {
            expect(seen.get(p), `${s.id} and ${seen.get(p)} share ${k} in ${when}`).toBeUndefined();
            seen.set(p, s.id);
          }
        }
      }
    }
    expect(new Set(SHORTCUTS.map((s) => s.id)).size).toBe(SHORTCUTS.length);
  });

  it('keeps every PS-1 tool key and DS-028 selection key', () => {
    const tools: [string, string][] = [
      ['tool.select', 'V'],
      ['tool.wall', 'W'],
      ['tool.room', 'R'],
      ['tool.door', 'D'],
      ['tool.window', 'N'],
      ['tool.measure', 'M'],
      ['tool.pan', 'H'],
    ];
    for (const [id, key] of tools) expect(shortcut(id).keys).toEqual([key]);
    expect(shortcut('selection.duplicate').keys).toEqual(['Mod+D']);
    expect(shortcut('selection.rotateLeft').keys).toEqual(['[']);
    expect(shortcut('selection.rotateRight').keys).toEqual([']']);
    expect(shortcut('edit.redo').keys).toEqual(['Mod+Shift+Z', 'Mod+Y']);
    expect(shortcut('tool.dimension').keys).toEqual(['L']);
    expect(shortcut('tool.note').keys).toEqual(['T']);
  });

  it('matches key presses as the editor handled them before', () => {
    const k = (key: string, o: Partial<KeyboardEvent> = {}) => ({
      key,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      ...o,
    });
    const sel = { selection: true };
    const none = { selection: false };
    expect(matchShortcut(k('w'), none)?.id).toBe('tool.wall');
    expect(matchShortcut(k('W', { shiftKey: true }), none)?.id).toBe('tool.wall');
    expect(matchShortcut(k('v', { ctrlKey: true }), none)).toBeNull();
    expect(matchShortcut(k('z', { metaKey: true }), none)?.id).toBe('edit.undo');
    expect(matchShortcut(k('Z', { metaKey: true, shiftKey: true }), none)?.id).toBe('edit.redo');
    expect(matchShortcut(k('y', { ctrlKey: true }), none)?.id).toBe('edit.redo');
    expect(matchShortcut(k('d', { ctrlKey: true }), sel)?.id).toBe('selection.duplicate');
    expect(matchShortcut(k('d', { ctrlKey: true }), none)).toBeNull();
    expect(matchShortcut(k('d'), sel)?.id).toBe('tool.door');
    expect(matchShortcut(k('Delete'), none)).toBeNull();
    expect(matchShortcut(k('Backspace'), sel)?.id).toBe('selection.delete');
    expect(matchShortcut(k('ArrowLeft', { shiftKey: true }), sel)?.id).toBe('selection.nudge10');
    expect(matchShortcut(k('ArrowLeft'), sel)?.id).toBe('selection.nudge');
    expect(matchShortcut(k('?', { shiftKey: true }), none)?.id).toBe('view.shortcuts');
    expect(matchShortcut(k('F10', { shiftKey: true }), none)?.id).toBe('edit.menu');
    expect(matchShortcut(k('ContextMenu'), none)?.id).toBe('edit.menu');
    expect(matchShortcut(k('F10'), none)).toBeNull();
  });

  it('shows Cmd on a Mac and Ctrl elsewhere', () => {
    expect(formatCombo('Mod+Shift+Z', true)).toBe('Cmd + Shift + Z');
    expect(formatCombo('Mod+Shift+Z', false)).toBe('Ctrl + Shift + Z');
    expect(formatKeys(shortcut('selection.delete'), false)).toBe('Delete or Backspace');
    expect(formatKeys(shortcut('edit.menu'), false)).toBe('Shift + F10 or Menu key');
  });
});

describe('single-key shortcuts switch (DS-030, WCAG 2.2 SC 2.1.4)', () => {
  const ev = (key: string, mods: Partial<KeyboardEvent> = {}) => ({
    key,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    ...mods,
  });
  it('turned off, letters and symbols do nothing; Ctrl, Delete, Escape and arrows still work', () => {
    const off = { selection: true, singleKeys: false };
    expect(matchShortcut(ev('w'), off)).toBeNull();
    expect(matchShortcut(ev('?', { shiftKey: true }), off)).toBeNull();
    expect(matchShortcut(ev('['), off)).toBeNull();
    expect(matchShortcut(ev('z', { ctrlKey: true }), off)?.id).toBe('edit.undo');
    expect(matchShortcut(ev('Delete'), off)?.id).toBe('selection.delete');
    expect(matchShortcut(ev('Escape'), off)?.id).toBe('edit.escape');
    expect(matchShortcut(ev('ArrowLeft'), off)?.id).toBe('selection.nudge');
    expect(matchShortcut(ev('w'), { selection: false })?.id).toBe('tool.wall');
  });
  it('knows which combinations are character keys', () => {
    expect(isCharacterKey('W')).toBe(true);
    expect(isCharacterKey('?')).toBe(true);
    expect(isCharacterKey('Mod+D')).toBe(false);
    expect(isCharacterKey('Escape')).toBe(false);
    expect(isCharacterKey('Shift+F10')).toBe(false);
  });
});
