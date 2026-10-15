import { tokens } from '@tatva/tokens';
import { color, FONT, typography } from './index';

describe('native theme', () => {
  it('maps semantic colours straight from the tokens', () => {
    expect(color.actionPrimary).toBe(tokens.color.brand);
    expect(color.bgPage).toBe(tokens.color['chalk-1']);
    expect(color.textPrimary).toBe(tokens.color['ink-1']);
  });

  it('uses Spectral for display roles and Plex for interface text, with em tracking in points', () => {
    expect(typography.display).toMatchObject({
      fontFamily: FONT.display,
      fontSize: 32,
      lineHeight: 36,
      letterSpacing: 0,
    });
    // QA-10: no letter-spacing outside the eyebrow.
    for (const [role, style] of Object.entries(typography)) {
      if (role !== 'eyebrow')
        expect({ role, tracking: style.letterSpacing }).toEqual({ role, tracking: 0 });
    }
    expect(typography.eyebrow.letterSpacing).toBeCloseTo(1.44);
    expect(typography.body).toMatchObject({ fontFamily: FONT.text, fontSize: 15, lineHeight: 22 });
    expect(typography.label.fontFamily).toBe(FONT.textMedium);
    expect(typography.eyebrow.textTransform).toBe('uppercase');
  });
});
