import type { DesignSceneAny } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { roomDesignStatus } from './workspace-scene.service';

/** AI3-02: the status of a room made from a concept. Scenes here are TEST FIXTURES. */
const m = (state: 'estimated' | 'calibrated' | 'site_verified') => ({
  value_mm: 3000,
  state,
  source: 'tape' as const,
  uncertainty_mm: 0,
});
const scene = (
  state: 'estimated' | 'site_verified',
  objects: { id: string }[] = [],
  openings: { width: ReturnType<typeof m> }[] = [],
) =>
  ({
    room: { width: m(state), depth: m(state), ceiling_height: m(state), openings },
    objects,
  }) as unknown as DesignSceneAny;

describe('roomDesignStatus (AI3-02)', () => {
  it('is an early design while any size is estimated', () => {
    expect(roomDesignStatus(scene('estimated'))).toBe('preliminary_design');
    expect(roomDesignStatus(null)).toBe('preliminary_design');
  });
  it('is a design with sizes when every size is measured on site', () => {
    expect(roomDesignStatus(scene('site_verified', [{ id: 'furniture-0' }]))).toBe(
      'dimensioned_design',
    );
  });
  it('a concept piece or an estimated opening keeps it early', () => {
    expect(roomDesignStatus(scene('site_verified', [{ id: 'concept-0' }]))).toBe(
      'preliminary_design',
    );
    expect(roomDesignStatus(scene('site_verified', [], [{ width: m('estimated') }]))).toBe(
      'preliminary_design',
    );
  });
});
