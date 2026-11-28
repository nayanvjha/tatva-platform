import { tokens } from '@tatva/tokens';
import { color, FONT, typography } from './index';
import { workspaceColor } from './workspace';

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

  it('workspace colours have the same keys as color and come from the scoped theme (D-ARD-03)', () => {
    expect(Object.keys(workspaceColor)).toEqual(Object.keys(color));
    expect(workspaceColor.bgPage).toBe(tokens.color['ws-ivory']);
    expect(workspaceColor.actionPrimary).toBe(tokens.color['ws-green']);
    expect(workspaceColor.textOnAction).toBe(tokens.color['ws-ivory']);
    expect(workspaceColor.borderSelected).toBe(tokens.color['ws-gold-deep']);
    expect(Object.values(workspaceColor)).not.toContain(tokens.color['ws-gold']);
  });

  it('no existing color value changed (ivory and bronze before the workspace theme)', () => {
    expect({ ...color }).toEqual(BASE_COLOR);
  });
});

/** `color` as it was on main ae2edd80, before the Tatva AI Redesign workspace theme. */
const BASE_COLOR = {
  bgPage: '#F9F6EE',
  bgSubtle: '#F3EEE4',
  bgSunken: '#EAE4D8',
  surfaceCard: '#FCFAF7',
  surfaceRaised: '#FFFFFF',
  surfaceSelected: '#EFE6D6',
  surfaceInverse: '#1E1D1A',
  textPrimary: '#1E1D1A',
  textSecondary: '#4A453E',
  textTertiary: '#6B675F',
  textDisabled: '#A69C90',
  textLink: '#7D5D2E',
  textOnAction: '#FFFFFF',
  textOnInverse: '#FFFFFF',
  borderSubtle: '#E3DCD0',
  borderDefault: '#CFC6B8',
  actionPrimary: '#7D5D2E',
  actionPrimaryPressed: '#6E5228',
  focusRing: '#7D5D2E',
  borderControl: '#7C7466',
  borderStrong: '#1E1D1A',
  borderSelected: '#7D5D2E',
  borderError: '#8E1B33',
  actionPrimaryHover: '#8A6A3C',
  actionSecondaryBorder: '#CFC6B8',
  actionTertiaryText: '#7D5D2E',
  actionTertiaryBgHover: '#F5EFE4',
  destructiveText: '#8E1B33',
  destructiveBg: '#8E1B33',
  destructiveBgSoft: '#F5DBD4',
  selectedBg: '#7D5D2E',
  selectedText: '#FFFFFF',
  focusHalo: '#EFE6D6',
  successText: '#2E7256',
  successBg: '#DBEDE3',
  warningText: '#8A5A10',
  warningBg: '#F6E3D2',
  dangerText: '#8E1B33',
  dangerBg: '#F5DBD4',
  infoText: '#2F5D7C',
  infoBg: '#DCE7EF',
  neutralText: '#4A453E',
  neutralBg: '#ECE8E4',
  verifiedIcon: '#7D5D2E',
  verifiedText: '#1E1D1A',
  verifiedBg: '#EFE6D6',
  scrim: 'rgba(30, 29, 26, 0.55)',
  viewerBg: '#1E1D1A',
  viewerText: '#F3EEE7',
  viewerTextSecondary: '#BEB4A9',
};
