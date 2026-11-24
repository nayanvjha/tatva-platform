import { afterEach, describe, expect, it, vi } from 'vitest';
import { darkThemeOn, htmlTheme } from './web-theme';

describe('web theme (G-01, D-G-09 dark shipped off)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('pins <html> to light while the switch is off', () => {
    expect(htmlTheme(false)).toBe('light');
    expect(htmlTheme(true)).toBeUndefined();
  });

  it('reads off when no API is configured or the flags route fails', async () => {
    vi.stubEnv('API_INTERNAL_URL', '');
    expect(await darkThemeOn()).toBe(false);
    vi.stubEnv('API_INTERNAL_URL', 'http://api.invalid');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
    expect(await darkThemeOn()).toBe(false);
  });
});
