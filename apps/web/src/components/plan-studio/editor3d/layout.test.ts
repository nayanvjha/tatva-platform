import { describe, expect, it } from 'vitest';
import { DOCK_TAB_EMPTY, DOCK_TAB_LABEL, SHELL_COPY } from './copy';
import { shellLayout, shellWidth, type ShellWidth } from './layout';

/** AHS-P05.1: the width classes and the Simple and Professional panel mapping (doc 23 5.4). */
const base = { viewOnly: false, modeSwitchAvailable: true };

describe('3D editor shell layout (AHS-P05.1)', () => {
  it('maps 1440 to wide, 1024 to medium and 768 to narrow', () => {
    expect(shellWidth(1440)).toBe('wide');
    expect(shellWidth(1281)).toBe('wide');
    expect(shellWidth(1280)).toBe('medium');
    expect(shellWidth(1024)).toBe('medium');
    expect(shellWidth(1023)).toBe('narrow');
    expect(shellWidth(768)).toBe('narrow');
    expect(shellWidth(375)).toBe('narrow');
  });

  it('Professional at 1440: scene column, inspector column, four dock tabs, Tatva AI column', () => {
    expect(shellLayout({ ...base, width: 'wide', mode: 'advanced' })).toEqual({
      width: 'wide',
      panels: 'advanced',
      proNeedsLargerScreen: false,
      toolbar: 'full',
      modeSwitch: true,
      scene: 'column',
      inspector: 'column',
      dock: 'tabs',
      dockTabs: ['history', 'operations', 'validation', 'jobs'],
      assistant: 'column',
      editable: true,
    });
  });

  it('Professional at 1024: scene as a drawer, Tatva AI as a dock tab', () => {
    const l = shellLayout({ ...base, width: 'medium', mode: 'advanced' });
    expect(l).toMatchObject({ toolbar: 'compact', scene: 'drawer', inspector: 'column' });
    expect(l.assistant).toBe('tab');
    expect(l.dockTabs).toEqual(['history', 'operations', 'validation', 'jobs', 'assistant']);
  });

  it('Simple hides the scene and the Pro tabs at every width it allows', () => {
    for (const width of ['wide', 'medium'] as ShellWidth[]) {
      const l = shellLayout({ ...base, width, mode: 'simple' });
      expect(l.scene).toBe('hidden');
      expect(l.inspector).toBe('column');
      expect(l.dockTabs.filter((t) => t !== 'assistant')).toEqual(['history', 'validation']);
      expect(l.modeSwitch).toBe(true);
    }
  });

  it('768 is Simple only: sheet inspector with History and Validation, Ask Tatva AI sheet', () => {
    for (const mode of ['simple', 'advanced'] as const) {
      const l = shellLayout({ ...base, width: 'narrow', mode });
      expect(l).toMatchObject({
        panels: 'simple',
        toolbar: 'simple',
        modeSwitch: false,
        scene: 'hidden',
        inspector: 'sheet',
        dock: 'summary',
        dockTabs: ['history', 'validation'],
        assistant: 'sheet',
      });
      // Professional chosen on a narrow screen says so; the saved mode is not changed here.
      expect(l.proNeedsLargerScreen).toBe(mode === 'advanced');
    }
  });

  it('view only: no operations, no Tatva AI, not editable', () => {
    for (const width of ['wide', 'medium', 'narrow'] as ShellWidth[]) {
      const l = shellLayout({ width, mode: 'advanced', viewOnly: true, modeSwitchAvailable: true });
      expect(l.editable).toBe(false);
      expect(l.assistant).toBe('hidden');
      expect(l.dockTabs).not.toContain('operations');
      expect(l.dockTabs).not.toContain('assistant');
    }
  });

  it('no mode switch where Simple is not available on this server', () => {
    const l = shellLayout({
      width: 'wide',
      mode: 'advanced',
      viewOnly: false,
      modeSwitchAvailable: false,
    });
    expect(l.modeSwitch).toBe(false);
  });

  it('copy: no em dash, and Tatva AI is never bare "AI"', () => {
    const words = [
      ...Object.values(SHELL_COPY),
      ...Object.values(DOCK_TAB_LABEL),
      ...Object.values(DOCK_TAB_EMPTY),
    ];
    for (const w of words) {
      expect(w).not.toMatch(/—/);
      expect(w.replace(/Tatva AI/g, '')).not.toMatch(/\bAI\b/);
    }
  });
});
