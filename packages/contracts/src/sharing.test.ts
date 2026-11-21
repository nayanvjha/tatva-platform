import { describe, expect, it } from 'vitest';
import {
  ApproveRedesignVersion,
  CreateHomeProjectStep,
  CreateRedesignShare,
  REDESIGN_SHARE_EXPIRY_DAYS,
  RedesignShareToken,
  UpdateHomeProjectStep,
  redesignReceivedPath,
  redesignSharedPath,
} from './sharing';

describe('EC-018 sharing contracts', () => {
  it('a link always ends: 30 days unless 7 is chosen, never "forever"', () => {
    expect(CreateRedesignShare.parse({})).toEqual({ expiry: '30_days' });
    expect(REDESIGN_SHARE_EXPIRY_DAYS).toEqual({ '7_days': 7, '30_days': 30 });
    expect(CreateRedesignShare.safeParse({ expiry: 'never' }).success).toBe(false);
  });

  it('tokens are 43 base64url characters, and the paths are fixed', () => {
    const token = 'a'.repeat(43);
    expect(RedesignShareToken.safeParse(token).success).toBe(true);
    expect(RedesignShareToken.safeParse(`${token}=`).success).toBe(false);
    expect(redesignSharedPath(token)).toBe(`/shared/room/${token}`);
    expect(redesignReceivedPath('c', 's')).toBe('/rooms/received/c/s');
  });

  it('approval needs an explicit confirm', () => {
    expect(ApproveRedesignVersion.safeParse({}).success).toBe(false);
    expect(ApproveRedesignVersion.safeParse({ confirm: false }).success).toBe(false);
    expect(ApproveRedesignVersion.safeParse({ confirm: true }).success).toBe(true);
  });

  it('a checklist "who" is words, never a phone number; dates are real dates', () => {
    expect(CreateHomeProjectStep.safeParse({ title: 'Soil test', who: 'Engineer' }).success).toBe(
      true,
    );
    for (const who of ['98765 43210', '+91-98765-43210', '9876543210'])
      expect(CreateHomeProjectStep.safeParse({ title: 'Call', who }).success).toBe(false);
    expect(CreateHomeProjectStep.safeParse({ title: 'x', due_on: '2027-02-30' }).success).toBe(
      false,
    );
    expect(UpdateHomeProjectStep.safeParse({}).success).toBe(false);
    expect(UpdateHomeProjectStep.safeParse({ done: true }).success).toBe(true);
  });
});
