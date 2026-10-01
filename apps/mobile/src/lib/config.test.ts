import { ConfigError, resolveApiBaseUrl } from './config';

describe('resolveApiBaseUrl', () => {
  it('requires a value and https in release builds', () => {
    expect(() => resolveApiBaseUrl(undefined, true)).toThrow(ConfigError);
    expect(() => resolveApiBaseUrl('http://api.tatva.test/api/v1', false)).toThrow(ConfigError);
    expect(resolveApiBaseUrl('https://api.tatva.test/api/v1/', false)).toBe(
      'https://api.tatva.test/api/v1',
    );
    expect(resolveApiBaseUrl('http://127.0.0.1:4000/api/v1', true)).toBe(
      'http://127.0.0.1:4000/api/v1',
    );
  });
});
