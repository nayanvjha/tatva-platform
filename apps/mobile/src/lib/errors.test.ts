import { ApiError, NetworkError } from './api/client';
import { messageFor } from './errors';
import { routeFor } from './routing';

describe('messageFor', () => {
  it('turns API codes into plain instructions without banned phrases', () => {
    expect(messageFor(new ApiError('OTP_INVALID', 401, 'r', { attempts_left: 2 }))).toBe(
      'That code is not right. 2 tries left.',
    );
    expect(messageFor(new ApiError('OTP_LOCKED', 423, 'r', { retry_after_s: 900 }))).toBe(
      'Too many wrong codes. Try again in 15 minutes.',
    );
    expect(messageFor(new ApiError('OTP_COOLDOWN', 429, 'r', { retry_after_s: 12 }))).toContain(
      '12 seconds',
    );
    expect(messageFor(new NetworkError('r', false))).toContain('offline');
    for (const code of ['INTERNAL_ERROR', 'FORBIDDEN'] as const) {
      expect(messageFor(new ApiError(code, 500, 'r'))).not.toMatch(/something went wrong/i);
    }
  });
});

describe('routeFor', () => {
  it('routes each next step to its screen', () => {
    expect(routeFor('consent')).toBe('/onboarding/consent');
    expect(routeFor('name')).toBe('/onboarding/name');
    expect(routeFor('role')).toBe('/onboarding/role');
    expect(routeFor('home')).toBe('/home');
    expect(routeFor('restore')).toBe('/account/delete');
    expect(routeFor('suspended')).toBe('/suspended');
  });
});
