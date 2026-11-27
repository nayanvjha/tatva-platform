import { DEFAULT_RULES, ruleValuesOf } from '@tatva/design';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { currentRuleValue } from '@/components/design/Findings';
import type * as ApiModule from '@/lib/api';
import { liveDesignRules, loadDesignRules, resetDesignRules, useDesignRules } from './design-rules';

const mockRequest = jest.fn<Promise<unknown>, [string, unknown?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: unknown) => mockRequest(path, opts) } };
});

/** AI3-03: the phone validates with the server's active rules, falling back to compiled defaults. */
beforeEach(() => {
  mockRequest.mockReset();
  resetDesignRules();
});

const served = (bedSide: number) => ({
  version: 'rules-test',
  rules: ruleValuesOf(DEFAULT_RULES).map((r) =>
    r.id === 'BED-01' ? { ...r, value_mm: bedSide } : r,
  ),
});

describe('design rules on the phone', () => {
  it('uses the compiled defaults until the server answers, then the served values', async () => {
    mockRequest.mockResolvedValue(served(450));
    const { result } = renderHook(() => useDesignRules());
    expect(result.current).toBe(DEFAULT_RULES);
    await waitFor(() => expect(result.current.bed_side.value_mm).toBe(450));
    expect(mockRequest).toHaveBeenCalledWith('/design/rules', expect.anything());
    // Findings show the value the validator uses.
    expect(currentRuleValue('BED-01', [])).toBe(450);
    expect(
      currentRuleValue('BED-01', [{ rule_id: 'BED-01', values: { value_mm: 300 } } as never]),
    ).toBe(300);
  });

  it('keeps the compiled defaults offline or on an error, and asks again next time', async () => {
    mockRequest.mockRejectedValueOnce(new Error('offline'));
    await act(() => loadDesignRules());
    expect(liveDesignRules()).toBe(DEFAULT_RULES);
    expect(currentRuleValue('BED-01', [])).toBe(600);
    mockRequest.mockResolvedValueOnce(served(500));
    await act(() => loadDesignRules());
    expect(liveDesignRules().bed_side.value_mm).toBe(500);
  });

  it('ignores a malformed answer', async () => {
    mockRequest.mockResolvedValue({ unexpected: true });
    await act(() => loadDesignRules());
    expect(liveDesignRules()).toBe(DEFAULT_RULES);
  });
});
