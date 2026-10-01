import { compareVersions, needsUpdate, storeUrl } from './version';

const none = { android: null, ios: null };

describe('version gate (A-16)', () => {
  it('compares x.y.z numerically', () => {
    expect(compareVersions('0.1.0', '0.1.0')).toBe(0);
    expect(compareVersions('0.9.0', '0.10.0')).toBe(-1);
    expect(compareVersions('1.0.1', '1.0.0')).toBe(1);
  });

  it('blocks only below the minimum for this platform', () => {
    expect(needsUpdate({ min_supported_version: none }, 'android', '0.1.0')).toBe(false);
    const gate = { min_supported_version: { android: '0.2.0', ios: null } };
    expect(needsUpdate(gate, 'android', '0.1.9')).toBe(true);
    expect(needsUpdate(gate, 'android', '0.2.0')).toBe(false);
    expect(needsUpdate(gate, 'ios', '0.0.1')).toBe(false);
    expect(needsUpdate(gate, 'android', undefined)).toBe(false);
  });

  it('links to the store only when the listing is known', () => {
    expect(storeUrl('android', 'in.tatva.app', undefined)).toBe('market://details?id=in.tatva.app');
    expect(storeUrl('ios', undefined, undefined)).toBeNull();
    expect(storeUrl('ios', undefined, '123')).toBe('itms-apps://apps.apple.com/app/id123');
  });
});
