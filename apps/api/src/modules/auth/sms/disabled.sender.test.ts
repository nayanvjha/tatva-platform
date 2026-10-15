import { describe, expect, it } from 'vitest';
import { DisabledSmsSender } from './disabled.sender';

describe('DisabledSmsSender (D-RW-08)', () => {
  it('never sends: every OTP send fails, so the OTP service records it as failed', async () => {
    await expect(new DisabledSmsSender().sendOtp()).rejects.toThrow(/disabled/);
  });
});
